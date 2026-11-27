// POST /api/forms/<form_uuid>: rate limit per hashed IP, Turnstile (server side, fail closed), validation with the
// shared spec, one messages row (is_test on preview hosts), a notification through the email outbox.
// JSON in, JSON out; a plain browser form post (no JavaScript) is answered with a redirect back with ?sent=1.
import { uuidv7 } from '@tpl/core/ids';
import { jsonError } from '@tpl/core/http';
import { sendEmail } from '@tpl/admin-core/modules/audience/email';
import { TURNSTILE_FIELD, validateSubmission, verifyTurnstile, type FieldSpec, type FormSettings } from '@tpl/admin-core/modules/audience/forms';
import { rateLimiter, rateLimitedResponse } from '@tpl/admin-core/auth/ratelimit';
import type { AdminEnv } from '@tpl/admin-core/env';
import { formUsesTurnstile, type FormRow } from './content.ts';
import type { SiteEnv } from './env.ts';
import type { SiteInfo } from './site.ts';

const MAX_BODY_BYTES = 64 * 1024;
const FORM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Rate-limit key: the visitor IP hashed with the project salt, so no address reaches the limiter or any log. */
export async function ipKey(request: Request, salt: string, scope: string): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'no-ip';
  return `${scope}:${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${scope}|${ip}`))).slice(0, 32)}`;
}

/** Same-origin check for browser posts: an Origin that is not this host is refused; no Origin (curl, server) passes. */
export function originOk(request: Request, url: URL): boolean {
  const o = request.headers.get('origin');
  if (!o) return true;
  try {
    return new URL(o).host === url.host;
  } catch {
    return false;
  }
}

async function readPayload(request: Request): Promise<{ payload: Record<string, unknown>; isJson: boolean } | null> {
  const len = Number(request.headers.get('content-length') ?? '0');
  if (len > MAX_BODY_BYTES) return null;
  const type = (request.headers.get('content-type') ?? '').toLowerCase();
  try {
    if (type.includes('application/json')) {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return null;
      const v: unknown = JSON.parse(text);
      return v && typeof v === 'object' && !Array.isArray(v) ? { payload: v as Record<string, unknown>, isJson: true } : null;
    }
    if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
      // Read the bytes first so a body without (or lying about) Content-Length is still capped.
      const buf = await request.arrayBuffer();
      if (buf.byteLength > MAX_BODY_BYTES) return null;
      const fd = await new Response(buf, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
      const payload: Record<string, unknown> = {};
      for (const [k, v] of fd.entries()) if (typeof v === 'string' && !(k in payload)) payload[k] = v;
      return { payload, isJson: false };
    }
  } catch {
    return null;
  }
  return null;
}

/** Where a no-JS post goes back to: the referring page when it is on this host, else the home page. */
function backTo(request: Request, url: URL, query: string): string {
  let path = '/';
  try {
    const ref = new URL(request.headers.get('referer') ?? '');
    if (ref.host === url.host) path = ref.pathname;
  } catch {
    /* no referer */
  }
  return `${path}?${query}`;
}

export interface FormDeps {
  fetch?: typeof fetch;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export async function submitForm(request: Request, url: URL, env: SiteEnv, site: SiteInfo, formUuid: string, deps: FormDeps = {}): Promise<Response> {
  const noStore = (r: Response): Response => {
    r.headers.set('cache-control', 'private, no-store');
    return r;
  };
  if (request.method !== 'POST') return noStore(new Response('method not allowed', { status: 405, headers: { allow: 'POST' } }));
  if (!originOk(request, url)) return noStore(jsonError(403, 'forbidden'));
  if (!FORM_UUID.test(formUuid)) return noStore(jsonError(404, 'not found'));
  if (!env.RATE_SALT) return noStore(jsonError(503, 'temporarily unavailable'));

  const limited = await rateLimiter(env.FORMS, (r) => ipKey(r, env.RATE_SALT!, 'form'))(request);
  if (!limited.allowed) return noStore(rateLimitedResponse(limited));

  const body = await readPayload(request);
  if (!body) return noStore(jsonError(400, 'invalid body'));
  const wantsJson = body.isJson || (request.headers.get('accept') ?? '').includes('application/json');

  const row = await env.DB
    .prepare('SELECT form_definition_uuid, display, fields_json, settings_json FROM form_definition WHERE form_definition_uuid = ? AND site_key = ? AND deleted_at_utc IS NULL')
    .bind(formUuid, site.site_key)
    .first<FormRow>();
  if (!row) return noStore(jsonError(404, 'not found'));
  const fields = JSON.parse(row.fields_json) as FieldSpec[];
  const settings = JSON.parse(row.settings_json) as Partial<FormSettings>;

  const fail = (status: number, error: string, errors?: Record<string, string>): Response =>
    noStore(
      wantsJson
        ? new Response(JSON.stringify({ ok: false, error, ...(errors ? { errors } : {}) }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
        : new Response(null, { status: 303, headers: { location: backTo(request, url, 'error=1') } }),
    );

  if (formUsesTurnstile(row)) {
    const t = await verifyTurnstile(text(body.payload[TURNSTILE_FIELD]), request.headers.get('cf-connecting-ip'), env.TURNSTILE_SECRET, deps.fetch);
    if (!t.ok) return fail(403, 'turnstile_failed');
  }

  const checked = validateSubmission({ fields, settings }, body.payload);
  if (!checked.ok) return fail(422, 'invalid', checked.errors);

  const v = checked.values;
  const extra: Record<string, string | boolean> = {};
  for (const [k, val] of Object.entries(v)) if (k !== 'name' && k !== 'email' && k !== 'message') extra[k] = val;
  const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? null;
  const uuid = uuidv7();
  await env.DB
    .prepare(
      'INSERT INTO messages (message_uuid, site_key, form_uuid, name, email, body, fields_json, country_code, is_test) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(uuid, site.site_key, row.form_definition_uuid, text(v.name), text(v.email), text(v.message), JSON.stringify(extra), country, site.is_preview ? 1 : 0)
    .run();

  if (settings.notify_to) {
    const lines = Object.entries(v).map(([k, val]) => `${k}: ${String(val)}`);
    // Mail is queued in the outbox (no provider needed); a failure to queue never loses the message row above.
    await sendEmail({ DB: env.DB, EMAIL_PROVIDER: env.EMAIL_PROVIDER } as unknown as Pick<AdminEnv, 'DB' | 'EMAIL_PROVIDER'>, {
      to: settings.notify_to,
      subject: `New message: ${row.display}`.slice(0, 200),
      text: lines.join('\n'),
      site: site.code,
      template: 'form_notify',
      isTest: site.is_preview,
    }).catch(() => undefined);
  }

  if (wantsJson) return noStore(new Response(JSON.stringify({ ok: true, id: uuid }), { status: 201, headers: { 'content-type': 'application/json; charset=utf-8' } }));
  return noStore(new Response(null, { status: 303, headers: { location: backTo(request, url, 'sent=1') } }));
}
