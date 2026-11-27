// Plumbing shared by the content modules: the module wrapper, site lookups, the batch wrapper and purge-job statements.

import { json, jsonError } from '@tpl/core/http';
import { uuidv7 } from '@tpl/core/ids';
import { auditStmt, isTestActor, route, runBatch } from '../../data.ts';
import type { AdminEnv } from '../../env.ts';
import type { AdminModule } from '../../modules.ts';
import type { ContentEnv } from './env.ts';

export { json, jsonError };

/** Injectable pieces (tests, and the site that wires the Analytics Engine 404 query). */
export interface ContentDeps {
  now?: () => Date;
  notFoundSource?: NotFoundSource;
  fetchImpl?: typeof fetch;
}

export type NotFoundSource = (site: { site_code: string; host_primary: string }, limit: number, env: ContentEnv) => Promise<{ path: string; hits: number }[]>;

export interface Ctx {
  req: Request;
  url: URL;
  env: ContentEnv;
  db: D1Database;
  /** Verified identity: email, `service:<name>` or `assistant:<who>`. */
  actor: string;
  now: () => Date;
  deps: ContentDeps;
}

export type Handler = (c: Ctx, segs: string[]) => Promise<Response | null>;

/** Build an AdminModule that claims `/api/<base>/...` for authenticated requests only. */
export function mod(base: string, handler: Handler, deps: ContentDeps = {}): AdminModule {
  return async (req: Request, env: AdminEnv, _ctx: ExecutionContext, actor: string | null) => {
    const url = new URL(req.url);
    const segs = route(url.pathname, base);
    if (!segs || actor === null) return null;
    return handler({ req, url, env: env as ContentEnv, db: env.DB, actor, now: deps.now ?? (() => new Date()), deps }, segs);
  };
}

/** Claude (MCP) never publishes, deletes, or touches settings, menus, snippets or redirects. */
export const isAssistant = (actor: string): boolean => actor.startsWith('assistant:');
export const humanOnly = (c: Ctx): Response | null => (isAssistant(c.actor) ? jsonError(403, 'human_only') : null);

export const nowIso = (c: Ctx): string => c.now().toISOString();

const TRIGGER_CODES: Record<string, number> = {
  has_children: 409,
  parent_in_trash: 409,
  parent_cycle: 409,
  parent_kind_not_allowed: 422,
  parent_other_site_or_locale: 422,
  translation_group_mismatch: 409,
  bad_script_origin: 422,
  script_origin_not_allowed: 422,
  media_version_step: 409,
};

/** runBatch, plus the trigger codes the content tables raise (data.ts maps only the generic ones). */
export async function batch(db: D1Database, stmts: D1PreparedStatement[]): Promise<D1Result[] | Response> {
  try {
    return await runBatch(db, stmts);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    for (const [code, status] of Object.entries(TRIGGER_CODES)) if (msg.includes(code)) return jsonError(status, code);
    throw e;
  }
}

export const ok = (data: Record<string, unknown> = {}, status = 200): Response => json({ ok: true, ...data }, { status });

export interface SiteRow {
  site_key: number;
  site_code: string;
  host_primary: string;
}

export const siteByCode = (db: D1Database, code: string | null) =>
  code ? db.prepare('SELECT site_key, site_code, host_primary FROM site_catalog WHERE site_code = ?').bind(code).first<SiteRow>() : Promise.resolve(null);

export async function requireSite(c: Ctx, code: unknown): Promise<SiteRow | Response> {
  if (typeof code !== 'string' || !code) return jsonError(422, 'site_required');
  return (await siteByCode(c.db, code)) ?? jsonError(404, 'unknown_site');
}

/** True when the locale is configured for the site. */
export async function hasLocale(db: D1Database, siteKey: number, locale: string): Promise<boolean> {
  return (await db.prepare('SELECT 1 AS x FROM site_locale WHERE site_key = ? AND locale_code = ?').bind(siteKey, locale).first()) !== null;
}

export const audit = (c: Ctx, action: string, table: string | null, uuid: string | null, detail: Record<string, unknown> = {}) => auditStmt(c.db, c.actor, action, table, uuid, detail, isTestActor(c.actor));

export const newUuid = (c: Ctx): string => uuidv7(c.now().getTime());

/** Cap a LIKE term: D1 refuses patterns over 50 bytes. */
export function likeTerm(q: string): string {
  let t = q.trim().replace(/[\\%_]/g, (m) => `\\${m}`);
  while (new TextEncoder().encode(`%${t}%`).length > 48) t = t.slice(0, -1);
  return `%${t}%`;
}

export const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(',');

// ---------------------------------------------------------------------------------------------------------------
// Purge jobs (CONTENT_MODEL.md section 7): a row in the same batch as the change; the cron sends it to the zone API.

export function purgeStmt(c: Ctx, siteKey: number | null, tags: Iterable<string>): D1PreparedStatement {
  const list = [...new Set(tags)];
  if (!list.length) throw new Error('purge job without tags');
  return c.db
    .prepare('INSERT INTO purge_job (purge_job_uuid, site_key, cache_tags_json, created_by, is_test, next_attempt_at_utc) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newUuid(c), siteKey, JSON.stringify(list), c.actor, isTestActor(c.actor) ? 1 : 0, nowIso(c));
}

/** Tags for a site-wide effect (settings, tags, structure). */
export const siteTags = (siteCode: string, locale?: string): string[] => [`site:${siteCode}`, ...(locale ? [`locale:${locale}`] : [])];
