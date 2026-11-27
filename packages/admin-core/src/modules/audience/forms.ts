/**
 * Forms as data: `form_definition.fields_json` holds a zod-validated field list; the site Worker (Phase L) loads the
 * definition and calls `validateSubmission` and `verifyTurnstile` from here.
 *   GET /api/forms?site&deleted    POST /api/forms    GET|PATCH|DELETE /api/forms/:uuid  (PATCH body and DELETE ?row_version carry row_version)
 *
 * Submission mapping (used by the site Worker): fields named `name`, `email` and `message` fill the messages
 * columns name, email, body; every other field goes into fields_json.
 */
import { z } from 'zod';
import { uuidv7 } from '@tpl/core/ids';
import { nowIso } from '@tpl/core/time';
import { auditStmt, json, readBody, route, runBatch, updateRow } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import type { AudienceEnv } from './env.ts';
import { bad, bool, methodNotAllowed, needActor, parseJsonObject, purgeJobStmt, siteKeyOf, UUID_RE } from './util.ts';

export const FIELD_TYPES = ['text', 'email', 'textarea', 'select', 'checkbox'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
/** Column limits of `messages`: name 200, email 320, body 20000. */
const COLUMN_MAX: Record<string, number> = { name: 200, email: 320, message: 20000 };
const DEFAULT_MAX: Record<FieldType, number> = { text: 200, email: 320, textarea: 5000, select: 200, checkbox: 0 };
const LOCALE = /^[a-z][a-z]*(-[A-Za-z0-9]+)*$/;
const labelMap = z.record(z.string().regex(LOCALE), z.string().max(200));

export const fieldSpec = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    type: z.enum(FIELD_TYPES),
    label_json: labelMap,
    required: z.boolean().default(false),
    max_length: z.number().int().min(1).max(20000).optional(),
    options: z.array(z.object({ value: z.string().min(1).max(200), label_json: labelMap.optional() }).strict()).max(50).optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.type === 'select' && !f.options?.length) ctx.addIssue({ code: 'custom', path: ['options'], message: 'select needs options' });
    if (f.type !== 'select' && f.options) ctx.addIssue({ code: 'custom', path: ['options'], message: 'only select has options' });
    if (f.type === 'checkbox' && f.max_length !== undefined) ctx.addIssue({ code: 'custom', path: ['max_length'], message: 'checkbox has no length' });
    const col = COLUMN_MAX[f.name];
    if (col !== undefined && f.max_length !== undefined && f.max_length > col) ctx.addIssue({ code: 'custom', path: ['max_length'], message: `${f.name} is capped at ${col}` });
    if (f.name === 'email' && f.type !== 'email') ctx.addIssue({ code: 'custom', path: ['type'], message: 'field "email" must be type email' });
  });
export type FieldSpec = z.infer<typeof fieldSpec>;

export const fieldList = z.array(fieldSpec).min(1).max(30).refine((fs) => new Set(fs.map((f) => f.name)).size === fs.length, { message: 'field names must be unique' });

export const formSettings = z
  .object({
    /** Verify a Turnstile token server-side before the submission is written (default on). */
    turnstile: z.boolean().default(true),
    success_message: labelMap.optional(),
    notify_to: z.string().max(320).optional(),
  })
  .strict();
export type FormSettings = z.infer<typeof formSettings>;

export interface FormDef {
  fields: FieldSpec[];
  settings?: Partial<FormSettings>;
}

export type SubmissionResult = { ok: true; values: Record<string, string | boolean> } | { ok: false; errors: Record<string, string> };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Token field the widget adds; never a form field. */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

/** Validate a visitor payload against the form's fields. Unknown keys are an error (junk and bots); values are trimmed. */
export function validateSubmission(def: FormDef, payload: unknown): SubmissionResult {
  const errors: Record<string, string> = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, errors: { _: 'invalid_payload' } };
  const input = payload as Record<string, unknown>;
  const known = new Set(def.fields.map((f) => f.name));
  for (const k of Object.keys(input)) if (k !== TURNSTILE_FIELD && !known.has(k)) errors[k] = 'unknown_field';
  const values: Record<string, string | boolean> = {};
  for (const f of def.fields) {
    const raw = input[f.name];
    if (f.type === 'checkbox') {
      const on = raw === true || raw === 'on' || raw === 'true' || raw === '1';
      if (raw !== undefined && !on && raw !== false && raw !== 'false' && raw !== '0' && raw !== '') errors[f.name] = 'invalid';
      else if (f.required && !on) errors[f.name] = 'required';
      values[f.name] = on;
      continue;
    }
    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      errors[f.name] = 'invalid';
      continue;
    }
    const v = (raw ?? '').trim();
    if (v === '') {
      if (f.required) errors[f.name] = 'required';
      values[f.name] = '';
      continue;
    }
    const max = Math.min(f.max_length ?? DEFAULT_MAX[f.type], COLUMN_MAX[f.name] ?? Infinity);
    if ([...v].length > max) errors[f.name] = 'too_long';
    else if (f.type === 'email' && !EMAIL.test(v)) errors[f.name] = 'invalid_email';
    else if (f.type === 'select' && !f.options?.some((o) => o.value === v)) errors[f.name] = 'invalid_option';
    values[f.name] = v;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values };
}

export interface TurnstileResult {
  ok: boolean;
  error?: string;
}

/**
 * Server-side Turnstile siteverify. Fails closed: a missing token or secret, a network error, a non-200 answer,
 * unreadable JSON or `success !== true` all return ok:false. The site Worker must refuse the submission then.
 */
export async function verifyTurnstile(token: string | null | undefined, ip: string | null | undefined, secret: string | null | undefined, fetchImpl: typeof fetch = fetch): Promise<TurnstileResult> {
  if (!secret) return { ok: false, error: 'not_configured' };
  if (!token || token.length > 2048) return { ok: false, error: 'missing_token' };
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    const data = (await res.json()) as { success?: unknown; 'error-codes'?: unknown };
    if (data.success === true) return { ok: true };
    const codes = Array.isArray(data['error-codes']) ? data['error-codes'].filter((c): c is string => typeof c === 'string') : [];
    return { ok: false, error: codes[0] ?? 'rejected' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

interface FormRow {
  site_key: number;
  form_definition_uuid: string;
  site_code: string;
  form_code: string;
  display: string;
  fields_json: string;
  settings_json: string;
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
}
const SELECT = `SELECT f.site_key, f.form_definition_uuid, s.site_code, f.form_code, f.display, f.fields_json, f.settings_json, f.row_version, f.created_at_utc, f.modified_at_utc, f.deleted_at_utc
  FROM form_definition f JOIN site_catalog s ON s.site_key = f.site_key`;
const shape = ({ fields_json, settings_json, form_definition_uuid, site_key: _k, ...r }: FormRow) => ({ uuid: form_definition_uuid, ...r, fields: JSON.parse(fields_json) as FieldSpec[], settings: parseJsonObject(settings_json) });
const get = (db: D1Database, uuid: string) => db.prepare(`${SELECT} WHERE f.form_definition_uuid = ?`).bind(uuid).first<FormRow>();

const createBody = z
  .object({ site: z.string(), form_code: z.string().regex(/^[a-z0-9_]{1,40}$/), display: z.string().min(1).max(200), fields: fieldList, settings: formSettings.default({ turnstile: true }) })
  .strict();
const patchBody = z.object({ row_version: z.number().int().min(1), display: z.string().min(1).max(200).optional(), fields: fieldList.optional(), settings: formSettings.optional() }).strict();

export const formsModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const url = new URL(req.url);
  const seg = route(url.pathname, 'forms');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  const m = req.method;
  const [uuid] = seg;
  if (seg.length > 1) return bad(404, 'not_found');

  if (!uuid) {
    if (m === 'GET') {
      const site = url.searchParams.get('site');
      const live = bool(url.searchParams.get('deleted')) ? '' : 'f.deleted_at_utc IS NULL';
      const where = [live, site ? 's.site_code = ?' : ''].filter(Boolean).join(' AND ');
      const r = await env.DB.prepare(`${SELECT} ${where ? `WHERE ${where}` : ''} ORDER BY f.form_definition_key LIMIT 200`).bind(...(site ? [site] : [])).all<FormRow>();
      return json({ ok: true, items: r.results.map(shape) });
    }
    if (m !== 'POST') return methodNotAllowed();
    const body = await readBody(req, createBody);
    if (body instanceof Response) return body;
    const siteKey = await siteKeyOf(env.DB, body.site);
    if (siteKey === null) return bad(422, 'unknown_site');
    const id = uuidv7();
    const r = await runBatch(env.DB, [
      env.DB.prepare('INSERT INTO form_definition (form_definition_uuid, site_key, form_code, display, fields_json, settings_json, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, siteKey, body.form_code, body.display, JSON.stringify(body.fields), JSON.stringify(body.settings), who),
      auditStmt(env.DB, who, 'forms.create', 'form_definition', id, { form_code: body.form_code }),
    ]);
    if (r instanceof Response) return r;
    return json({ ok: true, item: shape((await get(env.DB, id))!) }, { status: 201 });
  }

  if (!UUID_RE.test(uuid)) return bad(404, 'not_found');
  const row = await get(env.DB, uuid);
  if (!row) return bad(404, 'not_found');
  if (m === 'GET') return json({ ok: true, item: shape(row) });
  if (m === 'PATCH') {
    const body = await readBody(req, patchBody);
    if (body instanceof Response) return body;
    const set: Record<string, unknown> = {};
    if (body.display !== undefined) set.display = body.display;
    if (body.fields !== undefined) set.fields_json = body.fields;
    if (body.settings !== undefined) set.settings_json = body.settings;
    if (!Object.keys(set).length) return bad(422, 'nothing_to_update');
    const r = await runBatch(env.DB, [updateRow(env.DB, 'form_definition', 'form_definition_uuid', uuid, body.row_version, set, who), auditStmt(env.DB, who, 'forms.update', 'form_definition', uuid, { fields: Object.keys(set) }), purgeJobStmt(env.DB, row.site_key, [`form:${uuid}`], who)]);
    if (r instanceof Response) return r;
    return json({ ok: true, item: shape((await get(env.DB, uuid))!) });
  }
  if (m === 'DELETE') {
    const v = Number(url.searchParams.get('row_version'));
    if (!Number.isInteger(v) || v < 1) return bad(422, 'row_version_required');
    const r = await runBatch(env.DB, [updateRow(env.DB, 'form_definition', 'form_definition_uuid', uuid, v, { deleted_at_utc: nowIso() }, who), auditStmt(env.DB, who, 'forms.delete', 'form_definition', uuid), purgeJobStmt(env.DB, row.site_key, [`form:${uuid}`], who)]);
    return r instanceof Response ? r : json({ ok: true });
  }
  return methodNotAllowed();
};
