import type { AdminModule } from '../../modules.ts';
import { json, paging, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { guard } from './util.ts';

/** GET /api/audit?table&actor&limit&cursor: newest first; cursor = last audit_log_key seen. */
export const audit: AdminModule = async (req, env, _ctx, actor) => {
  const url = new URL(req.url);
  const seg = route(url.pathname, 'audit');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const { limit, cursor } = paging(url);
  const where: string[] = [];
  const args: unknown[] = [];
  const table = url.searchParams.get('table');
  const who = url.searchParams.get('actor');
  if (table) (where.push('table_name = ?'), args.push(table));
  if (who) (where.push('actor = ?'), args.push(who));
  if (cursor !== null) (where.push('audit_log_key < ?'), args.push(cursor));
  const sql = `SELECT audit_log_key, at_utc, actor, action_code, table_name, row_uuid, detail_json, is_test FROM audit_log${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY audit_log_key DESC LIMIT ?`;
  const rows = (await (env as OpsEnv).DB.prepare(sql).bind(...args, limit + 1).all<{ audit_log_key: number; detail_json: string; is_test: number }>()).results;
  const page = rows.slice(0, limit);
  const items = page.map(({ detail_json, is_test, ...r }) => ({ ...r, is_test: is_test === 1, detail: parse(detail_json) }));
  return json({ ok: true, items, next_cursor: rows.length > limit ? String(page[page.length - 1]!.audit_log_key) : null });
};

function parse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
