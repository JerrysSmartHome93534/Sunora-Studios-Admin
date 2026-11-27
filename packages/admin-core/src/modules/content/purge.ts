// Cache purge (CONTENT_MODEL.md section 7): which tags a change clears, and the job runner that sends them to the
// zone purge API with backoff. The cron (ops module) calls `processPurgeJobs`.

import { json } from '@tpl/core/http';
import { mod, type Ctx } from './util.ts';
import type { ContentEnv } from './env.ts';
import type { ItemRow } from './model.ts';

export const PURGE_MAX_ATTEMPTS = 8;
/** Cloudflare accepts at most 30 tags per purge request. */
export const PURGE_TAGS_PER_CALL = 30;
const BATCH = 20;

export interface ItemTagOptions {
  /** A change visitors see beyond the page itself: path change, first publish, unpublish, trash, home. Clears the whole site and locale. */
  structural?: boolean;
}

/**
 * Cache tags to clear for a change to one item: itself, its kind's archives, its collection's lists (the index page and
 * every page with a collection_list block for it carry `collection:<code>`), menus that link it, its translations.
 */
export async function itemPurgeTags(db: D1Database, row: Pick<ItemRow, 'content_item_uuid' | 'content_kind_code' | 'site_code' | 'locale_code' | 'translation_uuid' | 'content_item_key' | 'collection_code'>, opts: ItemTagOptions = {}): Promise<string[]> {
  const tags = new Set<string>([`item:${row.content_item_uuid}`, `kind:${row.content_kind_code}`]);
  if (row.collection_code) tags.add(`collection:${row.collection_code}`);
  if (opts.structural || row.content_kind_code === 'home') {
    tags.add(`site:${row.site_code}`);
    tags.add(`locale:${row.locale_code}`);
  }
  const [menus, sibs] = await db.batch<{ v: string }>([
    db.prepare('SELECT DISTINCT m.menu_code AS v FROM menu_item mi JOIN menu m ON m.menu_key = mi.menu_key WHERE mi.content_item_uuid = ? AND mi.deleted_at_utc IS NULL AND m.deleted_at_utc IS NULL').bind(row.content_item_uuid),
    db.prepare("SELECT content_item_uuid AS v FROM content_item WHERE translation_uuid = ? AND content_item_uuid <> ? AND status_code = 'published' AND deleted_at_utc IS NULL").bind(row.translation_uuid, row.content_item_uuid),
  ]);
  menus!.results.forEach((m) => tags.add(`menu:${m.v}`));
  sibs!.results.forEach((s) => tags.add(`item:${s.v}`));
  return [...tags];
}

interface Job {
  purge_job_key: number;
  purge_job_uuid: string;
  cache_tags_json: string;
  attempts: number;
}

/** Seconds to wait before attempt n+1: 1, 2, 4 ... minutes, capped at an hour. */
export const backoffSeconds = (attempts: number): number => Math.min(3600, 60 * 2 ** Math.max(0, attempts - 1));

/**
 * Send due purge jobs to the zone API by tag. A failure stays pending with attempts + 1 and a later next_attempt_at_utc;
 * after PURGE_MAX_ATTEMPTS it is 'failed'. In DEMO builds without a token jobs are marked done (there is no cache to clear).
 */
export async function processPurgeJobs(env: ContentEnv, fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<{ done: number; retried: number; failed: number }> {
  const db = env.DB;
  const nowIso = now.toISOString();
  const due = await db
    .prepare("SELECT purge_job_key, purge_job_uuid, cache_tags_json, attempts FROM purge_job WHERE status_code IN ('pending', 'running') AND next_attempt_at_utc <= ? ORDER BY next_attempt_at_utc, purge_job_key LIMIT ?")
    .bind(nowIso, BATCH)
    .all<Job>();
  const out = { done: 0, retried: 0, failed: 0 };
  for (const job of due.results) {
    // Claim: a crashed run leaves 'running' with a next_attempt in the near future, so it is picked up again later.
    const claim = await db
      .prepare("UPDATE purge_job SET status_code = 'running', next_attempt_at_utc = ? WHERE purge_job_key = ? AND status_code IN ('pending', 'running') AND next_attempt_at_utc <= ?")
      .bind(new Date(now.getTime() + 5 * 60_000).toISOString(), job.purge_job_key, nowIso)
      .run();
    if (claim.meta.changes !== 1) continue;
    const attempts = job.attempts + 1;
    let error = '';
    if (!env.CF_PURGE_TOKEN || !env.CF_ZONE_ID) {
      if (env.DEMO === '1') {
        await db.prepare("UPDATE purge_job SET status_code = 'done', attempts = ?, finished_at_utc = ?, last_error = '' WHERE purge_job_key = ?").bind(attempts, nowIso, job.purge_job_key).run();
        out.done++;
        continue;
      }
      error = 'purge_not_configured';
    } else {
      error = await purgeTags(env, fetchImpl, JSON.parse(job.cache_tags_json) as string[]);
    }
    if (!error) {
      await db.prepare("UPDATE purge_job SET status_code = 'done', attempts = ?, finished_at_utc = ?, last_error = '' WHERE purge_job_key = ?").bind(attempts, nowIso, job.purge_job_key).run();
      out.done++;
    } else if (attempts >= PURGE_MAX_ATTEMPTS) {
      await db.prepare("UPDATE purge_job SET status_code = 'failed', attempts = ?, finished_at_utc = ?, last_error = ? WHERE purge_job_key = ?").bind(attempts, nowIso, error, job.purge_job_key).run();
      out.failed++;
    } else {
      const next = new Date(now.getTime() + backoffSeconds(attempts) * 1000).toISOString();
      await db.prepare("UPDATE purge_job SET status_code = 'pending', attempts = ?, next_attempt_at_utc = ?, last_error = ? WHERE purge_job_key = ?").bind(attempts, next, error, job.purge_job_key).run();
      out.retried++;
    }
  }
  return out;
}

/** '' on success, else a short error code (never the response body: it may carry account detail). */
async function purgeTags(env: ContentEnv, fetchImpl: typeof fetch, tags: string[]): Promise<string> {
  for (let i = 0; i < tags.length; i += PURGE_TAGS_PER_CALL) {
    try {
      const res = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(env.CF_ZONE_ID!)}/purge_cache`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.CF_PURGE_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ tags: tags.slice(i, i + PURGE_TAGS_PER_CALL) }),
      });
      if (!res.ok) return `http_${res.status}`;
      const body = (await res.json().catch(() => null)) as { success?: boolean } | null;
      if (body && body.success === false) return 'api_refused';
    } catch {
      return 'network_error';
    }
  }
  return '';
}

/** GET /api/purge-status: how many purges are waiting (the "Live, cache clearing" badge) and the latest failures. */
export const purgeModule = () =>
  mod('purge-status', async (c: Ctx, segs) => {
    if (segs.length || c.req.method !== 'GET') return null;
    const [pending, failed] = await c.db.batch<Record<string, unknown>>([
      c.db.prepare("SELECT count(*) AS n FROM purge_job WHERE status_code IN ('pending', 'running')"),
      c.db.prepare("SELECT purge_job_uuid AS uuid, cache_tags_json AS tags, attempts, last_error, created_at_utc FROM purge_job WHERE status_code = 'failed' ORDER BY purge_job_key DESC LIMIT 10"),
    ]);
    return json({ ok: true, pending: (pending!.results[0] as { n: number }).n, failed: failed!.results });
  });
