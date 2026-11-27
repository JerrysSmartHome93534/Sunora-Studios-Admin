import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import { budgetReport, purgeCounts } from './budget.ts';
import type { OpsEnv } from './env.ts';
import { sitesReport } from './sites.ts';
import { deps, guard, isoDaysAgo, safe } from './util.ts';

/** GET /api/overview: one call for the dashboard. Every section is independent, so an empty or missing table never fails it. */
export const overview: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'overview');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const e = env as OpsEnv;
  const db = e.DB;
  const now = deps.now();
  const n = (sql: string, ...args: unknown[]) => safe(async () => (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0, 0);

  const [newMessages, matchPending, assistantDrafts, readyForReview, purge, siteRows, budget] = await Promise.all([
    n("SELECT count(*) AS n FROM messages WHERE status_code = 'new' AND is_test = 0 AND erased_at_utc IS NULL"),
    n("SELECT count(*) AS n FROM contact_match_queue WHERE status_code = 'open'"),
    n("SELECT count(*) AS n FROM content_item WHERE assistant_touched = 1 AND status_code = 'draft' AND deleted_at_utc IS NULL"),
    n("SELECT count(*) AS n FROM board_cards WHERE stage_code = 'ready_for_review' AND deleted_at_utc IS NULL"),
    safe(() => purgeCounts(db), { pending: 0, failed: 0 }),
    safe(() => sitesReport(e), []),
    safe(() => budgetReport(e), null),
  ]);
  const failing = siteRows.filter((s) => !s.health.ok);

  const byDay = await safe(
    async () => (await db.prepare('SELECT substr(created_at_utc, 1, 10) AS date, count(*) AS n FROM messages WHERE created_at_utc >= ? AND is_test = 0 GROUP BY date ORDER BY date').bind(isoDaysAgo(now, 7)).all<{ date: string; n: number }>()).results,
    [],
  );
  const signups7 = await n('SELECT count(*) AS n FROM signups WHERE created_at_utc >= ? AND is_test = 0', isoDaysAgo(now, 7));
  const stages = await safe(async () => (await db.prepare('SELECT stage_code, count(*) AS n FROM board_cards WHERE deleted_at_utc IS NULL GROUP BY stage_code').all<{ stage_code: string; n: number }>()).results, []);
  const draftRows = await safe(
    async () =>
      (await db.prepare("SELECT content_item_uuid AS uuid, title, path, content_kind_code AS kind, assistant_touched, modified_at_utc FROM content_item WHERE status_code = 'draft' AND deleted_at_utc IS NULL ORDER BY modified_at_utc DESC LIMIT 5").all<{ assistant_touched: number }>()).results,
    [],
  );
  const pubRows = await safe(
    async () => (await db.prepare("SELECT content_item_uuid AS uuid, title, path, content_kind_code AS kind, published_at_utc FROM content_item WHERE status_code = 'published' AND deleted_at_utc IS NULL ORDER BY published_at_utc DESC LIMIT 5").all()).results,
    [],
  );

  const worst = budget?.items.reduce<{ code: string; fraction: number } | null>((w, i) => (!w || i.fraction > w.fraction ? { code: i.code, fraction: i.fraction } : w), null) ?? null;
  return json({
    ok: true,
    generated_at: now.toISOString(),
    needs_attention: {
      new_messages: newMessages,
      failed_purge_jobs: purge.failed,
      health_failures: failing.length,
      contact_match_pending: matchPending,
      drafts_awaiting_review: assistantDrafts + readyForReview,
      detail: { assistant_drafts: assistantDrafts, board_ready_for_review: readyForReview, failing_sites: failing.map((s) => s.site_code) },
    },
    inbox_7d: { total: byDay.reduce((a, r) => a + r.n, 0), by_day: byDay, signups: signups7 },
    pipeline: Object.fromEntries(stages.map((s) => [s.stage_code, s.n])),
    drafts: draftRows.map((d) => ({ ...d, assistant_touched: d.assistant_touched === 1 })),
    recent_publishes: pubRows,
    sites: { total: siteRows.length, healthy: siteRows.length - failing.length, failing: failing.map((s) => ({ site_code: s.site_code, error: s.health.error ?? `status ${s.health.status}` })) },
    budget: { configured: budget?.configured ?? false, warn: budget?.warn ?? false, error: budget?.error ?? null, worst, purge },
  });
};
