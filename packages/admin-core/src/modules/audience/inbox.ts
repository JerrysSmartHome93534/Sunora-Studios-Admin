/**
 * Inbox: form messages and email signups. Visitor-written text is returned as typed; the MCP layer wraps it later.
 *   GET /api/inbox/messages?status&site&form&include_test&limit&cursor      GET /api/inbox/messages/:uuid
 *   PATCH /api/inbox/messages/:uuid {row_version, status}                   GET /api/inbox/counts?include_test
 *   GET /api/inbox/signups?site&include_test&limit&cursor
 * is_test rows are hidden unless include_test=1 (standards/DATA_RULES.md).
 */
import { z } from 'zod';
import { auditStmt, json, paging, readBody, route, runBatch, updateRow } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import type { AudienceEnv } from './env.ts';
import { bad, bool, methodNotAllowed, needActor, pageOf, parseJsonObject, UUID_RE } from './util.ts';

export const MESSAGE_STATUSES = ['new', 'read', 'replied', 'archived', 'spam'] as const;
const statusBody = z.object({ row_version: z.number().int().min(1), status: z.enum(MESSAGE_STATUSES) }).strict();

const MSG_SELECT = `SELECT m.message_key, m.message_uuid AS uuid, s.site_code AS site, f.form_code AS form, f.form_definition_uuid AS form_uuid, m.name, m.email, m.body, m.fields_json,
  m.status_code AS status, m.country_code AS country, m.is_test, m.erased_at_utc, m.row_version, m.created_at_utc
  FROM messages m JOIN site_catalog s ON s.site_key = m.site_key LEFT JOIN form_definition f ON f.form_definition_uuid = m.form_uuid`;

type MsgRow = { message_key: number; fields_json: string; is_test: number } & Record<string, unknown>;
const shape = ({ message_key: _k, fields_json, is_test, ...r }: MsgRow) => ({ ...r, fields: parseJsonObject(fields_json), is_test: is_test === 1 });

async function listMessages(url: URL, env: AudienceEnv): Promise<Response> {
  const { limit, cursor } = paging(url);
  const where: string[] = [];
  const binds: unknown[] = [];
  const status = url.searchParams.get('status');
  if (status) {
    if (!(MESSAGE_STATUSES as readonly string[]).includes(status)) return bad(422, 'invalid_status');
    where.push('m.status_code = ?');
    binds.push(status);
  }
  const site = url.searchParams.get('site');
  if (site) (where.push('s.site_code = ?'), binds.push(site));
  const form = url.searchParams.get('form');
  if (form) (where.push('(f.form_code = ? OR f.form_definition_uuid = ?)'), binds.push(form, form));
  if (!bool(url.searchParams.get('include_test'))) where.push('m.is_test = 0');
  if (cursor !== null) (where.push('m.message_key < ?'), binds.push(cursor));
  const sql = `${MSG_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.message_key DESC LIMIT ?`;
  const r = await env.DB.prepare(sql).bind(...binds, limit + 1).all<MsgRow>();
  const page = pageOf(r.results, limit, 'message_key');
  return json({ ok: true, items: page.rows.map(shape), next_cursor: page.next_cursor });
}

async function counts(url: URL, env: AudienceEnv): Promise<Response> {
  const test = bool(url.searchParams.get('include_test')) ? '' : 'AND x.is_test = 0';
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const q = (table: string, extra: string) =>
    env.DB
      .prepare(`SELECT s.site_code AS site, count(*) AS n FROM ${table} x JOIN site_catalog s ON s.site_key = x.site_key WHERE x.created_at_utc >= ? ${extra} ${test} GROUP BY s.site_code`)
      .bind(since)
      .all<{ site: string; n: number }>();
  const [msgs, sign, unhandled] = await Promise.all([q('messages', "AND x.status_code = 'new'"), q('signups', ''), env.DB.prepare(`SELECT count(*) AS n FROM messages x WHERE x.status_code = 'new' ${test}`).first<{ n: number }>()]);
  const by = (rows: { site: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.site, r.n]));
  const total = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);
  return json({
    ok: true,
    since,
    new_messages_7d: { total: total(msgs.results), by_site: by(msgs.results) },
    signups_7d: { total: total(sign.results), by_site: by(sign.results) },
    unhandled_messages: unhandled?.n ?? 0,
  });
}

async function listSignups(url: URL, env: AudienceEnv): Promise<Response> {
  const { limit, cursor } = paging(url);
  const where: string[] = [];
  const binds: unknown[] = [];
  const site = url.searchParams.get('site');
  if (site) (where.push('s.site_code = ?'), binds.push(site));
  if (!bool(url.searchParams.get('include_test'))) where.push('x.is_test = 0');
  if (cursor !== null) (where.push('x.signup_key < ?'), binds.push(cursor));
  const r = await env.DB
    .prepare(
      `SELECT x.signup_key, x.signup_uuid AS uuid, s.site_code AS site, x.email, x.utm_source, x.country_code AS country, x.is_test, x.erased_at_utc, x.created_at_utc
         FROM signups x JOIN site_catalog s ON s.site_key = x.site_key ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY x.signup_key DESC LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<{ signup_key: number; is_test: number } & Record<string, unknown>>();
  const page = pageOf(r.results, limit, 'signup_key');
  return json({ ok: true, items: page.rows.map(({ signup_key: _k, is_test, ...x }) => ({ ...x, is_test: is_test === 1 })), next_cursor: page.next_cursor });
}

export const inboxModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const url = new URL(req.url);
  const seg = route(url.pathname, 'inbox');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  const [area, id] = seg;
  const m = req.method;
  if (area === 'counts' && seg.length === 1) return m === 'GET' ? counts(url, env) : methodNotAllowed();
  if (area === 'signups' && seg.length === 1) return m === 'GET' ? listSignups(url, env) : methodNotAllowed();
  if (area !== 'messages' || seg.length > 2) return bad(404, 'not_found');
  if (!id) return m === 'GET' ? listMessages(url, env) : methodNotAllowed();
  if (!UUID_RE.test(id)) return bad(404, 'not_found');
  if (m === 'GET') {
    const row = await env.DB.prepare(`${MSG_SELECT} WHERE m.message_uuid = ?`).bind(id).first<MsgRow>();
    return row ? json({ ok: true, item: shape(row) }) : bad(404, 'not_found');
  }
  if (m !== 'PATCH') return methodNotAllowed();
  const body = await readBody(req, statusBody);
  if (body instanceof Response) return body;
  const exists = await env.DB.prepare('SELECT 1 AS x FROM messages WHERE message_uuid = ?').bind(id).first();
  if (!exists) return bad(404, 'not_found');
  const r = await runBatch(env.DB, [updateRow(env.DB, 'messages', 'message_uuid', id, body.row_version, { status_code: body.status }, who), auditStmt(env.DB, who, 'inbox.set_status', 'messages', id, { status: body.status })]);
  if (r instanceof Response) return r;
  const row = await env.DB.prepare(`${MSG_SELECT} WHERE m.message_uuid = ?`).bind(id).first<MsgRow>();
  return json({ ok: true, item: shape(row!) });
};
