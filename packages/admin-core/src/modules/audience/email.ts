/**
 * Outgoing email. No provider is wired in the template (config email.provider null): every message waits in
 * `email_outbox` (status 'queued') for a sender to drain, exactly like Neighborhood Blocks' dev outbox fallback.
 * `sendEmail` never throws for want of a provider, so a notification never fails a form submit or a sign-in.
 *   GET /api/email/outbox?status&limit&cursor
 */
import { uuidv7 } from '@tpl/core/ids';
import { json, paging, route } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import type { AudienceEnv } from './env.ts';
import { bad, methodNotAllowed, needActor, pageOf } from './util.ts';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** site_code the mail belongs to (optional). */
  site?: string;
  template?: string;
  isTest?: boolean;
}
export interface SendResult {
  ok: boolean;
  /** 'outbox' = queued for a sender; 'rejected' = bad address or subject. */
  delivered: 'outbox' | 'rejected';
  uuid?: string;
  error?: string;
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export async function sendEmail(env: Pick<AudienceEnv, 'DB' | 'EMAIL_PROVIDER'>, msg: EmailMessage): Promise<SendResult> {
  const to = msg.to.trim();
  if (!ADDRESS.test(to) || to.length > 320) return { ok: false, delivered: 'rejected', error: 'bad_address' };
  const subject = msg.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
  if (!subject) return { ok: false, delivered: 'rejected', error: 'empty_subject' };
  // A configured provider is drained by the sender job; until one exists the row simply stays queued.
  const uuid = uuidv7();
  await env.DB
    .prepare(
      `INSERT INTO email_outbox (email_outbox_uuid, site_key, to_address, subject, body_text, body_html, template_code, is_test)
       VALUES (?, (SELECT site_key FROM site_catalog WHERE site_code = ?), ?, ?, ?, ?, ?, ?)`,
    )
    .bind(uuid, msg.site ?? null, to, subject, msg.text, msg.html ?? null, msg.template ?? null, msg.isTest ? 1 : 0)
    .run();
  return { ok: true, delivered: 'outbox', uuid };
}

export const emailModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const url = new URL(req.url);
  const seg = route(url.pathname, 'email');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  if (seg.join('/') !== 'outbox') return bad(404, 'not_found');
  if (req.method !== 'GET') return methodNotAllowed();
  const { limit, cursor } = paging(url);
  const where: string[] = [];
  const binds: unknown[] = [];
  const status = url.searchParams.get('status');
  if (status) {
    if (!['queued', 'sending', 'sent', 'failed', 'cancelled'].includes(status)) return bad(422, 'invalid_status');
    where.push('e.status_code = ?');
    binds.push(status);
  }
  if (cursor !== null) (where.push('e.email_outbox_key < ?'), binds.push(cursor));
  const r = await env.DB
    .prepare(
      `SELECT e.email_outbox_key, e.email_outbox_uuid AS uuid, s.site_code AS site, e.to_address, e.subject, e.template_code, e.status_code AS status, e.attempts, e.last_error, e.is_test, e.created_at_utc, e.sent_at_utc
         FROM email_outbox e LEFT JOIN site_catalog s ON s.site_key = e.site_key ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.email_outbox_key DESC LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<{ email_outbox_key: number; is_test: number } & Record<string, unknown>>();
  const page = pageOf(r.results, limit, 'email_outbox_key');
  return json({ ok: true, provider: env.EMAIL_PROVIDER || null, items: page.rows.map(({ email_outbox_key: _k, is_test, ...x }) => ({ ...x, is_test: is_test === 1 })), next_cursor: page.next_cursor });
};
