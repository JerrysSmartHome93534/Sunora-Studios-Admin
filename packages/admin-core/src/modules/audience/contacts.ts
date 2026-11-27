/**
 * Contacts (CRM): people, identities per channel, consent ledger, suppression by email hash, duplicates queue,
 * CSV import (staging -> commit) and erasure through the Phase D gate (database/migrations/0004_contacts.sql).
 *   GET|POST /api/contacts            GET|PATCH /api/contacts/:uuid        POST /api/contacts/:uuid/identities
 *   POST /api/contacts/:uuid/erase {row_version, confirm:true}
 *   GET /api/contacts/duplicates?status   POST /api/contacts/duplicates/:uuid/decide {decision:'merge'|'keep', survivor:'a'|'b', row_version}
 *   GET|POST /api/contacts/suppression
 *   POST /api/contacts/import (JSON {csv, format} or text/csv)   GET|DELETE /api/contacts/import/:batch   POST /api/contacts/import/:batch/commit?limit
 */
import { z } from 'zod';
import { linkedinTable, parseCsv } from '@tpl/core/csv';
import { uuidv7 } from '@tpl/core/ids';
import { nowIso } from '@tpl/core/time';
import { auditStmt, isTestActor, json, paging, readBody, route, runBatch, updateRow } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import type { AudienceEnv } from './env.ts';
import { bad, likeTerm, methodNotAllowed, needActor, parseJsonObject, sha256Hex, UUID_RE } from './util.ts';

export const CHANNELS = ['email', 'instagram', 'linkedin', 'tiktok', 'phone', 'website'] as const;
export type Channel = (typeof CHANNELS)[number];
export const LIFECYCLES = ['subscriber', 'lead', 'client', 'collaborator', 'fan', 'press', 'other'] as const;
const IMPORT_MAX_ROWS = 2000;
const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The value as stored in contact_identity.value_normalized (lower case, no spaces; handles instead of URLs), or null if unusable. */
export function normalizeIdentity(channel: Channel, raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  switch (channel) {
    case 'email':
      return EMAIL.test(t) && t.length <= 320 ? t : null;
    case 'phone': {
      const v = t.replace(/[\s().-]/g, '');
      return /^\+?[0-9]{7,15}$/.test(v) ? v : null;
    }
    case 'website': {
      const v = t.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
      return v.includes('.') && !/\s/.test(v) ? v : null;
    }
    default: {
      const host = channel === 'linkedin' ? /linkedin\.com\/(?:in|pub|company)\// : channel === 'instagram' ? /instagram\.com\// : /tiktok\.com\//;
      const stripped = t.replace(/^https?:\/\/(?:www\.)?/, '').replace(/[?#].*$/, '');
      const afterHost = host.test(stripped) ? stripped.replace(new RegExp(`^.*?${host.source}`), '') : stripped;
      const v = afterHost.replace(/^@/, '').replace(/\/+$/, '');
      return v && !/[ /@]/.test(v) ? v : null;
    }
  }
}

const identityIn = z.object({ channel: z.enum(CHANNELS), value: z.string().min(1).max(500) }).strict();
const createBody = z
  .object({
    display_name: z.string().max(200).default(''),
    lifecycle_code: z.enum(LIFECYCLES).default('subscriber'),
    notes: z.string().max(5000).default(''),
    identities: z.array(identityIn).max(10).default([]),
    /** Channels the person consented to (manual note); each writes a consent ledger row. */
    consent_channels: z.array(z.enum(CHANNELS)).max(6).default([]),
  })
  .strict()
  .refine((b) => b.display_name.trim() !== '' || b.identities.length > 0, { message: 'name or identity required' });
const patchBody = z.object({ row_version: z.number().int().min(1), display_name: z.string().max(200).optional(), lifecycle_code: z.enum(LIFECYCLES).optional(), notes: z.string().max(5000).optional() }).strict();
const identityBody = identityIn;
const decideBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('keep') }).strict(),
  z.object({ decision: z.literal('merge'), survivor: z.enum(['a', 'b']), row_version: z.number().int().min(1) }).strict(),
]);
const suppressBody = z.object({ email: z.string().max(320), reason: z.enum(['unsubscribe', 'bounce', 'complaint', 'manual']).default('manual') }).strict();
const importJson = z.object({ csv: z.string().max(IMPORT_MAX_BYTES), format: z.enum(['linkedin', 'generic']).default('generic') }).strict();
const eraseBody = z.object({ row_version: z.number().int().min(1), confirm: z.literal(true) }).strict();

interface ContactRow {
  contact_key: number;
  contact_uuid: string;
  display_name: string;
  lifecycle_code: string;
  notes: string;
  merged_into_contact_key: number | null;
  is_test: number;
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
}
const CONTACT_COLS = 'contact_key, contact_uuid, display_name, lifecycle_code, notes, merged_into_contact_key, is_test, row_version, created_at_utc, modified_at_utc, deleted_at_utc';
const findContact = (db: D1Database, uuid: string) => db.prepare(`SELECT ${CONTACT_COLS} FROM contact WHERE contact_uuid = ?`).bind(uuid).first<ContactRow>();

async function suppressed(db: D1Database, email: string): Promise<boolean> {
  const h = await sha256Hex(email);
  return (await db.prepare('SELECT 1 AS x FROM contact_suppression WHERE email_hash_sha256 = ?').bind(h).first()) !== null;
}

/** Which of these (channel, normalized) pairs already belong to a contact. Chunked: D1 allows 100 bound values. */
async function existingIdentities(db: D1Database, pairs: { channel: Channel; value: string }[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < pairs.length; i += 40) {
    const chunk = pairs.slice(i, i + 40);
    const where = chunk.map(() => '(i.channel_code = ? AND i.value_normalized = ?)').join(' OR ');
    const r = await db
      .prepare(`SELECT i.channel_code, i.value_normalized, c.contact_uuid FROM contact_identity i JOIN contact c ON c.contact_key = i.contact_key WHERE ${where}`)
      .bind(...chunk.flatMap((p) => [p.channel, p.value]))
      .all<{ channel_code: string; value_normalized: string; contact_uuid: string }>();
    for (const x of r.results) found.set(`${x.channel_code}\u0000${x.value_normalized}`, x.contact_uuid);
  }
  return found;
}

const identityInsert = (db: D1Database, uuid: string, channel: Channel, raw: string, normalized: string, primary: boolean, source: string) =>
  db
    .prepare('INSERT INTO contact_identity (contact_key, original_contact_key, channel_code, value_raw, value_normalized, is_primary, source_code) SELECT contact_key, contact_key, ?, ?, ?, ?, ? FROM contact WHERE contact_uuid = ?')
    .bind(channel, raw.slice(0, 500), normalized, primary ? 1 : 0, source, uuid);
const consentInsert = (db: D1Database, uuid: string, channel: Channel, basis: string, source: string, by: string) =>
  db.prepare('INSERT INTO contact_consent_log (contact_key, channel_code, basis_code, source_text, created_by) SELECT contact_key, ?, ?, ?, ? FROM contact WHERE contact_uuid = ?').bind(channel, basis, source, by, uuid);

type Ident = { channel: Channel; raw: string; value: string };
function normalizeAll(list: { channel: Channel; value: string }[]): Ident[] | { channel: string } {
  const seen = new Set<string>();
  const out: Ident[] = [];
  for (const i of list) {
    const value = normalizeIdentity(i.channel, i.value);
    if (!value) return { channel: i.channel };
    const k = `${i.channel}\u0000${value}`;
    if (!seen.has(k)) (seen.add(k), out.push({ channel: i.channel, raw: i.value, value }));
  }
  return out;
}

async function create(req: Request, env: AudienceEnv, who: string): Promise<Response> {
  const body = await readBody(req, createBody);
  if (body instanceof Response) return body;
  const ids = normalizeAll(body.identities);
  if (!Array.isArray(ids)) return bad(422, 'invalid_identity', { channel: ids.channel });
  for (const i of ids) if (i.channel === 'email' && (await suppressed(env.DB, i.value))) return bad(409, 'suppressed');
  const dup = await existingIdentities(env.DB, ids);
  const hit = ids.find((i) => dup.has(`${i.channel}\u0000${i.value}`));
  if (hit) return bad(409, 'identity_exists', { channel: hit.channel, contact_uuid: dup.get(`${hit.channel}\u0000${hit.value}`) });
  const uuid = uuidv7();
  const stmts = [
    env.DB.prepare('INSERT INTO contact (contact_uuid, display_name, lifecycle_code, notes, is_test, modified_by) VALUES (?, ?, ?, ?, ?, ?)').bind(uuid, body.display_name.trim(), body.lifecycle_code, body.notes, isTestActor(who) ? 1 : 0, who),
    ...ids.map((i, n) => identityInsert(env.DB, uuid, i.channel, i.raw, i.value, n === 0 || !ids.slice(0, n).some((p) => p.channel === i.channel), 'manual')),
    ...[...new Set(body.consent_channels)].map((c) => consentInsert(env.DB, uuid, c, 'manual_note', 'added in admin', who)),
    auditStmt(env.DB, who, 'contacts.create', 'contact', uuid),
  ];
  const r = await runBatch(env.DB, stmts);
  if (r instanceof Response) return r;
  return json({ ok: true, item: await detail(env.DB, uuid) }, { status: 201 });
}

async function detail(db: D1Database, uuid: string) {
  const c = await findContact(db, uuid);
  if (!c || c.deleted_at_utc) return null;
  const key = c.contact_key;
  const [ids, consent, touches, merged, into] = await Promise.all([
    db.prepare('SELECT channel_code AS channel, value_raw AS value, value_normalized AS normalized, is_primary, source_code AS source, created_at_utc FROM contact_identity WHERE contact_key = ? ORDER BY contact_identity_key').bind(key).all(),
    db.prepare('SELECT channel_code AS channel, basis_code AS basis, source_text, created_by, created_at_utc FROM contact_consent_log WHERE contact_key = ? ORDER BY contact_consent_log_key DESC LIMIT 50').bind(key).all(),
    db.prepare('SELECT touch_code AS touch, source_table, occurred_at_utc FROM contact_touch_log WHERE contact_key = ? ORDER BY occurred_at_utc DESC LIMIT 50').bind(key).all(),
    db.prepare('SELECT contact_uuid FROM contact WHERE merged_into_contact_key = ?').bind(key).all<{ contact_uuid: string }>(),
    c.merged_into_contact_key === null ? Promise.resolve(null) : db.prepare('SELECT contact_uuid FROM contact WHERE contact_key = ?').bind(c.merged_into_contact_key).first<{ contact_uuid: string }>(),
  ]);
  return {
    uuid: c.contact_uuid,
    display_name: c.display_name,
    lifecycle_code: c.lifecycle_code,
    notes: c.notes,
    is_test: c.is_test === 1,
    row_version: c.row_version,
    created_at_utc: c.created_at_utc,
    modified_at_utc: c.modified_at_utc,
    merged_into: into?.contact_uuid ?? null,
    merged_from: merged.results.map((m) => m.contact_uuid),
    identities: ids.results,
    consent: consent.results,
    touches: touches.results,
  };
}

async function list(url: URL, env: AudienceEnv): Promise<Response> {
  const { limit } = paging(url);
  const where = ['c.deleted_at_utc IS NULL', 'c.merged_into_contact_key IS NULL'];
  const binds: unknown[] = [];
  const lc = url.searchParams.get('lifecycle');
  if (lc) {
    if (!(LIFECYCLES as readonly string[]).includes(lc)) return bad(422, 'invalid_lifecycle');
    where.push('c.lifecycle_code = ?');
    binds.push(lc);
  }
  const q = likeTerm(url.searchParams.get('q') ?? '');
  if (q) {
    where.push("(lower(c.display_name) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM contact_identity i WHERE i.contact_key = c.contact_key AND i.value_normalized LIKE ? ESCAPE '\\'))");
    binds.push(q, q);
  }
  const cur = url.searchParams.get('cursor');
  if (cur) {
    const [m, u] = cur.split('|');
    if (!m || !u || !UUID_RE.test(u)) return bad(422, 'invalid_cursor');
    where.push('(c.modified_at_utc, c.contact_uuid) < (?, ?)');
    binds.push(m, u);
  }
  const r = await env.DB
    .prepare(
      `SELECT c.contact_uuid AS uuid, c.display_name, c.lifecycle_code, c.is_test, c.row_version, c.modified_at_utc,
              (SELECT i.value_normalized FROM contact_identity i WHERE i.contact_key = c.contact_key AND i.channel_code = 'email' ORDER BY i.is_primary DESC, i.contact_identity_key LIMIT 1) AS email
         FROM contact c WHERE ${where.join(' AND ')} ORDER BY c.modified_at_utc DESC, c.contact_uuid DESC LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<{ uuid: string; modified_at_utc: string; is_test: number }>();
  const more = r.results.length > limit;
  const rows = r.results.slice(0, limit);
  const last = rows[rows.length - 1];
  return json({ ok: true, items: rows.map((x) => ({ ...x, is_test: x.is_test === 1 })), next_cursor: more && last ? `${last.modified_at_utc}|${last.uuid}` : null });
}

async function addIdentity(req: Request, env: AudienceEnv, who: string, uuid: string): Promise<Response> {
  const body = await readBody(req, identityBody);
  if (body instanceof Response) return body;
  const c = await findContact(env.DB, uuid);
  if (!c || c.deleted_at_utc || c.merged_into_contact_key !== null) return bad(404, 'not_found');
  const value = normalizeIdentity(body.channel, body.value);
  if (!value) return bad(422, 'invalid_identity', { channel: body.channel });
  if (body.channel === 'email' && (await suppressed(env.DB, value))) return bad(409, 'suppressed');
  const dup = (await existingIdentities(env.DB, [{ channel: body.channel, value }])).get(`${body.channel}\u0000${value}`);
  if (dup) return bad(409, 'identity_exists', { contact_uuid: dup });
  const has = await env.DB.prepare('SELECT 1 AS x FROM contact_identity WHERE contact_key = ? AND channel_code = ?').bind(c.contact_key, body.channel).first();
  const r = await runBatch(env.DB, [identityInsert(env.DB, uuid, body.channel, body.value, value, !has, 'manual'), auditStmt(env.DB, who, 'contacts.add_identity', 'contact', uuid, { channel: body.channel })]);
  if (r instanceof Response) return r;
  return json({ ok: true, item: await detail(env.DB, uuid) }, { status: 201 });
}

async function duplicates(url: URL, env: AudienceEnv): Promise<Response> {
  const status = url.searchParams.get('status') ?? 'open';
  if (!['open', 'merged', 'kept_separate'].includes(status)) return bad(422, 'invalid_status');
  const { limit } = paging(url, 100);
  const name = (col: string) => `(SELECT display_name FROM contact WHERE contact_key = q.${col})`;
  const uuidOf = (col: string) => `(SELECT contact_uuid FROM contact WHERE contact_key = q.${col})`;
  const ver = (col: string) => `(SELECT row_version FROM contact WHERE contact_key = q.${col})`;
  const r = await env.DB
    .prepare(
      `SELECT q.contact_match_queue_uuid AS uuid, q.reason_text AS reason, q.score, q.status_code AS status, q.created_at_utc, q.decided_at_utc, q.decided_by,
              ${uuidOf('contact_key_a')} AS a_uuid, ${name('contact_key_a')} AS a_name, ${ver('contact_key_a')} AS a_row_version,
              ${uuidOf('contact_key_b')} AS b_uuid, ${name('contact_key_b')} AS b_name, ${ver('contact_key_b')} AS b_row_version
         FROM contact_match_queue q WHERE q.status_code = ? ORDER BY q.score DESC, q.contact_match_queue_key LIMIT ?`,
    )
    .bind(status, limit)
    .all();
  return json({ ok: true, items: r.results });
}

async function decide(req: Request, env: AudienceEnv, who: string, uuid: string): Promise<Response> {
  const body = await readBody(req, decideBody);
  if (body instanceof Response) return body;
  const q = await env.DB.prepare('SELECT contact_match_queue_uuid, contact_key_a AS a, contact_key_b AS b, status_code FROM contact_match_queue WHERE contact_match_queue_uuid = ?').bind(uuid).first<{ a: number; b: number; status_code: string }>();
  if (!q) return bad(404, 'not_found');
  if (q.status_code !== 'open') return bad(409, 'already_decided');
  const decided = (status: string) => env.DB.prepare('UPDATE contact_match_queue SET status_code = ?, decided_at_utc = ?, decided_by = ? WHERE contact_match_queue_uuid = ? AND status_code = ?').bind(status, nowIso(), who, uuid, 'open');
  if (body.decision === 'keep') {
    const r = await runBatch(env.DB, [decided('kept_separate'), auditStmt(env.DB, who, 'contacts.keep_separate', 'contact_match_queue', uuid)]);
    return r instanceof Response ? r : json({ ok: true, status: 'kept_separate' });
  }
  const [win, lose] = body.survivor === 'a' ? [q.a, q.b] : [q.b, q.a];
  const loser = await env.DB.prepare('SELECT contact_uuid FROM contact WHERE contact_key = ?').bind(lose).first<{ contact_uuid: string }>();
  const winner = await env.DB.prepare('SELECT contact_uuid, deleted_at_utc FROM contact WHERE contact_key = ?').bind(win).first<{ contact_uuid: string; deleted_at_utc: string | null }>();
  if (!loser || !winner || winner.deleted_at_utc) return bad(409, 'contact_unavailable');
  const r = await runBatch(env.DB, [
    env.DB.prepare('UPDATE contact_identity SET contact_key = ? WHERE contact_key = ?').bind(win, lose),
    updateRow(env.DB, 'contact', 'contact_uuid', loser.contact_uuid, body.row_version, { merged_into_contact_key: win }, who),
    decided('merged'),
    auditStmt(env.DB, who, 'contacts.merge', 'contact', loser.contact_uuid, { into: winner.contact_uuid }),
  ]);
  if (r instanceof Response) return r;
  return json({ ok: true, status: 'merged', survivor: winner.contact_uuid, merged: loser.contact_uuid });
}

async function suppression(req: Request, env: AudienceEnv, who: string): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const email = url.searchParams.get('email');
    if (email) {
      const v = normalizeIdentity('email', email);
      return v ? json({ ok: true, suppressed: await suppressed(env.DB, v) }) : bad(422, 'invalid_email');
    }
    const { limit } = paging(url);
    const r = await env.DB.prepare('SELECT email_hash_sha256 AS hash, reason_code AS reason, created_at_utc FROM contact_suppression ORDER BY created_at_utc DESC, email_hash_sha256 LIMIT ?').bind(limit).all();
    return json({ ok: true, items: r.results });
  }
  if (req.method !== 'POST') return methodNotAllowed();
  const body = await readBody(req, suppressBody);
  if (body instanceof Response) return body;
  const email = normalizeIdentity('email', body.email);
  if (!email) return bad(422, 'invalid_email');
  const hash = await sha256Hex(email);
  const r = await runBatch(env.DB, [
    env.DB.prepare('INSERT INTO contact_suppression (email_hash_sha256, reason_code) VALUES (?, ?) ON CONFLICT (email_hash_sha256) DO NOTHING').bind(hash, body.reason),
    auditStmt(env.DB, who, 'contacts.suppress', 'contact_suppression', null, { reason: body.reason, hash_prefix: hash.slice(0, 8) }),
  ]);
  return r instanceof Response ? r : json({ ok: true, hash }, { status: 201 });
}

// ---- CSV import ---------------------------------------------------------------------------------------------------

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', fullname: 'name', displayname: 'name', firstname: 'first', givenname: 'first', lastname: 'last', surname: 'last', familyname: 'last',
  email: 'email', emailaddress: 'email', mail: 'email', url: 'linkedin', linkedin: 'linkedin', linkedinurl: 'linkedin', profileurl: 'linkedin',
  instagram: 'instagram', tiktok: 'tiktok', phone: 'phone', phonenumber: 'phone', mobile: 'phone', website: 'website',
  company: 'company', organization: 'company', position: 'position', title: 'position', jobtitle: 'position', connectedon: 'connected_on',
};
export interface ImportPayload {
  name: string;
  email: string;
  linkedin: string;
  instagram: string;
  tiktok: string;
  phone: string;
  website: string;
  company: string;
  position: string;
  connected_on: string;
  format: 'linkedin' | 'generic';
}
const IMPORT_CHANNELS: Channel[] = ['email', 'linkedin', 'instagram', 'tiktok', 'phone', 'website'];

/** Map CSV rows to payloads. LinkedIn exports have note lines above the header; both "First Name" / "name" styles work. */
export function importRows(csv: string, format: 'linkedin' | 'generic'): { payloads: ImportPayload[]; recognized: string[] } {
  const rows = parseCsv(csv);
  const table = format === 'linkedin' ? linkedinTable(rows) : { header: rows[0] ?? [], rows: rows.slice(1) };
  const header = table.header.map((h) => HEADER_ALIASES[h.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? '');
  const recognized = [...new Set(header.filter(Boolean))];
  const objs = table.rows.map((r) => {
    const o: Record<string, string> = {};
    header.forEach((k, i) => {
      if (k && !o[k]) o[k] = (r[i] ?? '').trim();
    });
    return o;
  });
  const payloads = objs.map((o): ImportPayload => ({
    name: o.name || [o.first, o.last].filter(Boolean).join(' '),
    email: o.email ?? '',
    linkedin: o.linkedin ?? '',
    instagram: o.instagram ?? '',
    tiktok: o.tiktok ?? '',
    phone: o.phone ?? '',
    website: o.website ?? '',
    company: o.company ?? '',
    position: o.position ?? '',
    connected_on: o.connected_on ?? '',
    format,
  }));
  return { payloads, recognized };
}

function identitiesOf(p: ImportPayload): { ids: Ident[]; invalid: string | null } {
  const ids: Ident[] = [];
  for (const channel of IMPORT_CHANNELS) {
    const raw = p[channel];
    if (!raw) continue;
    const value = normalizeIdentity(channel, raw);
    if (!value) return { ids, invalid: `invalid_${channel}` };
    ids.push({ channel, raw, value });
  }
  return { ids, invalid: null };
}

async function importStage(req: Request, env: AudienceEnv, who: string): Promise<Response> {
  let csv: string;
  let format: 'linkedin' | 'generic';
  if ((req.headers.get('content-type') ?? '').includes('text/csv')) {
    csv = await req.text();
    format = new URL(req.url).searchParams.get('format') === 'linkedin' ? 'linkedin' : 'generic';
    if (csv.length > IMPORT_MAX_BYTES) return bad(413, 'too_large');
  } else {
    const b = await readBody(req, importJson);
    if (b instanceof Response) return b;
    ({ csv, format } = b);
  }
  const { payloads, recognized } = importRows(csv, format);
  if (!recognized.length) return bad(422, 'no_known_columns', { expected: Object.keys(HEADER_ALIASES) });
  if (!payloads.length) return bad(422, 'no_rows');
  if (payloads.length > IMPORT_MAX_ROWS) return bad(413, 'too_many_rows', { max: IMPORT_MAX_ROWS });
  const batch = uuidv7();
  let errors = 0;
  const stmts = payloads.map((p, i) => {
    const { ids, invalid } = identitiesOf(p);
    const problem = invalid ?? (!p.name && !ids.length ? 'empty_row' : '');
    if (problem) errors++;
    return env.DB.prepare('INSERT INTO contact_import_staging (batch_uuid, row_number, payload_json, status_code, message) VALUES (?, ?, ?, ?, ?)').bind(batch, i + 1, JSON.stringify(p), problem ? 'error' : 'pending', problem);
  });
  for (let i = 0; i < stmts.length; i += 100) {
    const r = await runBatch(env.DB, stmts.slice(i, i + 100));
    if (r instanceof Response) return r;
  }
  const a = await runBatch(env.DB, [auditStmt(env.DB, who, 'contacts.import_stage', 'contact_import_staging', batch, { rows: payloads.length, errors })]);
  if (a instanceof Response) return a;
  return json({ ok: true, batch_uuid: batch, total: payloads.length, pending: payloads.length - errors, errors, recognized_columns: recognized }, { status: 201 });
}

async function importStatus(env: AudienceEnv, batch: string): Promise<Response> {
  const c = await env.DB.prepare('SELECT status_code AS status, count(*) AS n FROM contact_import_staging WHERE batch_uuid = ? GROUP BY status_code').bind(batch).all<{ status: string; n: number }>();
  if (!c.results.length) return bad(404, 'not_found');
  const issues = await env.DB.prepare("SELECT row_number, status_code AS status, message FROM contact_import_staging WHERE batch_uuid = ? AND status_code IN ('error','skipped') ORDER BY row_number LIMIT 50").bind(batch).all();
  return json({ ok: true, batch_uuid: batch, counts: Object.fromEntries(c.results.map((x) => [x.status, x.n])), issues: issues.results });
}

async function importCommit(url: URL, env: AudienceEnv, who: string, batch: string): Promise<Response> {
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') ?? 500) || 500));
  const rows = await env.DB
    .prepare("SELECT contact_import_staging_key AS k, row_number, payload_json FROM contact_import_staging WHERE batch_uuid = ? AND status_code = 'pending' ORDER BY row_number LIMIT ?")
    .bind(batch, limit)
    .all<{ k: number; row_number: number; payload_json: string }>();
  if (!rows.results.length) {
    const any = await env.DB.prepare('SELECT 1 AS x FROM contact_import_staging WHERE batch_uuid = ? LIMIT 1').bind(batch).first();
    return any ? json({ ok: true, promoted: 0, skipped: 0, remaining: 0 }) : bad(404, 'not_found');
  }
  const parsed = rows.results.map((r) => ({ ...r, p: parseJsonObject(r.payload_json) as unknown as ImportPayload }));
  const all = parsed.flatMap((r) => identitiesOf(r.p).ids);
  const existing = await existingIdentities(env.DB, all);
  const taken = new Set<string>();
  const now = nowIso();
  let promoted = 0;
  let skipped = 0;
  let pending: D1PreparedStatement[] = [];
  const flush = async (): Promise<Response | null> => {
    if (!pending.length) return null;
    const r = await runBatch(env.DB, pending);
    pending = [];
    return r instanceof Response ? r : null;
  };
  const stage = (k: number, status: string, message: string) => env.DB.prepare('UPDATE contact_import_staging SET status_code = ?, message = ? WHERE contact_import_staging_key = ?').bind(status, message, k);
  for (const r of parsed) {
    const { ids, invalid } = identitiesOf(r.p);
    const skip = async (why: string) => {
      skipped++;
      pending.push(stage(r.k, 'skipped', why));
    };
    if (invalid) {
      await skip(invalid);
      continue;
    }
    if (!r.p.name && !ids.length) {
      await skip('empty_row');
      continue;
    }
    let blocked = '';
    for (const i of ids) {
      const key = `${i.channel}\u0000${i.value}`;
      if (i.channel === 'email' && (await suppressed(env.DB, i.value))) blocked = 'suppressed';
      else if (existing.has(key) || taken.has(key)) blocked ||= 'exists';
    }
    if (blocked) {
      await skip(blocked);
      continue;
    }
    ids.forEach((i) => taken.add(`${i.channel}\u0000${i.value}`));
    const uuid = uuidv7();
    const source = r.p.format === 'linkedin' ? 'import_linkedin' : 'import_csv';
    const notes = [r.p.position, r.p.company].filter(Boolean).join(' at ').slice(0, 5000);
    pending.push(
      env.DB.prepare('INSERT INTO contact (contact_uuid, display_name, lifecycle_code, notes, is_test, modified_by) VALUES (?, ?, ?, ?, ?, ?)').bind(uuid, r.p.name.slice(0, 200), r.p.format === 'linkedin' ? 'other' : 'subscriber', notes, isTestActor(who) ? 1 : 0, who),
      ...ids.map((i, n) => identityInsert(env.DB, uuid, i.channel, i.raw, i.value, !ids.slice(0, n).some((p) => p.channel === i.channel), source)),
      ...[...new Set(ids.map((i) => i.channel))].map((c) => consentInsert(env.DB, uuid, c, 'imported_connection', `csv import ${batch}`, who)),
      env.DB.prepare("INSERT INTO contact_touch_log (contact_key, touch_code, source_table, source_key, occurred_at_utc) SELECT contact_key, 'import', 'contact_import_staging', ?, ? FROM contact WHERE contact_uuid = ?").bind(r.k, now, uuid),
      ...(r.p.name
        ? [
            env.DB
              .prepare(
                `INSERT OR IGNORE INTO contact_match_queue (contact_match_queue_uuid, contact_key_a, contact_key_b, reason_text, score)
                 SELECT ?, min(x.contact_key, n.contact_key), max(x.contact_key, n.contact_key), 'same_name', 0.6
                   FROM contact n JOIN contact x ON lower(x.display_name) = lower(n.display_name) AND x.contact_key <> n.contact_key AND x.deleted_at_utc IS NULL AND x.merged_into_contact_key IS NULL
                  WHERE n.contact_uuid = ? LIMIT 1`,
              )
              .bind(uuidv7(), uuid),
          ]
        : []),
      stage(r.k, 'promoted', uuid),
    );
    promoted++;
    if (pending.length >= 200) {
      const f = await flush();
      if (f) return f;
    }
  }
  pending.push(auditStmt(env.DB, who, 'contacts.import_commit', 'contact_import_staging', batch, { promoted, skipped }));
  const f = await flush();
  if (f) return f;
  const left = await env.DB.prepare("SELECT count(*) AS n FROM contact_import_staging WHERE batch_uuid = ? AND status_code = 'pending'").bind(batch).first<{ n: number }>();
  return json({ ok: true, promoted, skipped, remaining: left?.n ?? 0 });
}

// ---- erasure ------------------------------------------------------------------------------------------------------

/**
 * DATA_RULES "Erasure": identities, notes and touches go; messages and signups tied to the person are blanked
 * (config contacts.erase_messages); the suppression hash stays. One atomic batch, with the Phase D gate opened by a
 * meta row first and closed last, so a failure anywhere (stale version included) leaves nothing half done.
 */
async function erase(req: Request, env: AudienceEnv, who: string, uuid: string): Promise<Response> {
  const body = await readBody(req, eraseBody);
  if (body instanceof Response) return body;
  const c = await findContact(env.DB, uuid);
  if (!c || c.deleted_at_utc) return bad(404, 'not_found');
  const k = c.contact_key;
  const emails = (await env.DB.prepare("SELECT value_normalized AS v FROM contact_identity WHERE contact_key = ? AND channel_code = 'email'").bind(k).all<{ v: string }>()).results.map((r) => r.v);
  const hashes = await Promise.all(emails.map(sha256Hex));
  const eraseMessages = env.ERASE_MESSAGES !== '0';
  const now = nowIso();
  const mineEmail = "lower(trim(email)) IN (SELECT value_normalized FROM contact_identity WHERE contact_key = ?1 AND channel_code = 'email')";
  const stmts: D1PreparedStatement[] = [env.DB.prepare("INSERT INTO meta (meta_code, value_text) VALUES ('erasure_contact_key', ?)").bind(String(k))];
  for (const h of hashes) stmts.push(env.DB.prepare("INSERT INTO contact_suppression (email_hash_sha256, reason_code) VALUES (?, 'erasure') ON CONFLICT (email_hash_sha256) DO NOTHING").bind(h));
  if (eraseMessages) {
    // `row_version = row_version` keeps the stale-write trigger quiet: erasure is not an editor save.
    stmts.push(
      env.DB
        .prepare(
          `UPDATE messages SET name = '', email = '', body = '', fields_json = '{}', erased_at_utc = ?2, modified_by = ?3, row_version = row_version
            WHERE erased_at_utc IS NULL AND (${mineEmail} OR message_key IN (SELECT source_key FROM contact_touch_log WHERE contact_key = ?1 AND source_table = 'messages'))`,
        )
        .bind(k, now, who),
      env.DB
        .prepare(
          `UPDATE signups SET email = '', erased_at_utc = ?2
            WHERE erased_at_utc IS NULL AND (${mineEmail} OR signup_key IN (SELECT source_key FROM contact_touch_log WHERE contact_key = ?1 AND source_table = 'signups'))`,
        )
        .bind(k, now),
    );
  }
  stmts.push(
    env.DB.prepare("INSERT INTO contact_consent_log (contact_key, channel_code, basis_code, source_text, created_by) SELECT DISTINCT contact_key, channel_code, 'withdrawn', 'erasure', ? FROM contact_identity WHERE contact_key = ?").bind(who, k),
    env.DB.prepare('DELETE FROM contact_identity WHERE contact_key = ?').bind(k),
    env.DB.prepare('DELETE FROM contact_touch_log WHERE contact_key = ?').bind(k),
    env.DB.prepare("UPDATE contact SET display_name = '', notes = '', modified_by = ?, row_version = row_version WHERE merged_into_contact_key = ?").bind(who, k),
    updateRow(env.DB, 'contact', 'contact_uuid', uuid, body.row_version, { display_name: '', notes: '', deleted_at_utc: now }, who),
    auditStmt(env.DB, who, 'contacts.erase', 'contact', uuid, { messages_blanked: eraseMessages, suppressed_emails: hashes.length }),
    env.DB.prepare("DELETE FROM meta WHERE meta_code = 'erasure_contact_key'"),
  );
  const r = await runBatch(env.DB, stmts);
  if (r instanceof Response) return r;
  return json({ ok: true, erased: uuid, suppressed_emails: hashes.length, messages_blanked: eraseMessages });
}

export const contactsModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const url = new URL(req.url);
  const seg = route(url.pathname, 'contacts');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  const m = req.method;
  const [a, b, c] = seg;
  if (!a) return m === 'GET' ? list(url, env) : m === 'POST' ? create(req, env, who) : methodNotAllowed();
  if (a === 'duplicates') {
    if (seg.length === 1) return m === 'GET' ? duplicates(url, env) : methodNotAllowed();
    if (seg.length === 3 && c === 'decide' && b && UUID_RE.test(b)) return m === 'POST' ? decide(req, env, who, b) : methodNotAllowed();
    return bad(404, 'not_found');
  }
  if (a === 'suppression') return seg.length === 1 ? suppression(req, env, who) : bad(404, 'not_found');
  if (a === 'import') {
    if (seg.length === 1) return m === 'POST' ? importStage(req, env, who) : methodNotAllowed();
    if (!b || !UUID_RE.test(b)) return bad(404, 'not_found');
    if (seg.length === 2) {
      if (m === 'GET') return importStatus(env, b);
      if (m === 'DELETE') {
        const r = await runBatch(env.DB, [env.DB.prepare('DELETE FROM contact_import_staging WHERE batch_uuid = ?').bind(b), auditStmt(env.DB, who, 'contacts.import_discard', 'contact_import_staging', b)]);
        return r instanceof Response ? r : json({ ok: true });
      }
      return methodNotAllowed();
    }
    if (seg.length === 3 && c === 'commit') return m === 'POST' ? importCommit(url, env, who, b) : methodNotAllowed();
    return bad(404, 'not_found');
  }
  if (!UUID_RE.test(a) || seg.length > 2) return bad(404, 'not_found');
  if (!b) {
    if (m === 'GET') {
      const d = await detail(env.DB, a);
      return d ? json({ ok: true, item: d }) : bad(404, 'not_found');
    }
    if (m !== 'PATCH') return methodNotAllowed();
    const body = await readBody(req, patchBody);
    if (body instanceof Response) return body;
    const set: Record<string, unknown> = {};
    if (body.display_name !== undefined) set.display_name = body.display_name.trim();
    if (body.lifecycle_code !== undefined) set.lifecycle_code = body.lifecycle_code;
    if (body.notes !== undefined) set.notes = body.notes;
    if (!Object.keys(set).length) return bad(422, 'nothing_to_update');
    const cur = await findContact(env.DB, a);
    if (!cur || cur.deleted_at_utc) return bad(404, 'not_found');
    const r = await runBatch(env.DB, [updateRow(env.DB, 'contact', 'contact_uuid', a, body.row_version, set, who), auditStmt(env.DB, who, 'contacts.update', 'contact', a, { fields: Object.keys(set) })]);
    return r instanceof Response ? r : json({ ok: true, item: await detail(env.DB, a) });
  }
  if (b === 'identities') return m === 'POST' ? addIdentity(req, env, who, a) : methodNotAllowed();
  if (b === 'erase') return m === 'POST' ? erase(req, env, who, a) : methodNotAllowed();
  return bad(404, 'not_found');
};
