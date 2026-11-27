import { registerBuiltinJobs, registerJob, scheduled as opsScheduled } from './modules/ops/index.ts';
import { processPurgeJobs, runScheduled } from './modules/content/index.ts';
import { pruneUnusedVersions, refreshAnalytics, refreshVisits, rollupBeacon } from './modules/audience/index.ts';

/**
 * The one place cron jobs are registered, in run order (a tick runs the due jobs in this order).
 * Calling it again rebuilds the same registry, so it is safe to repeat; the Worker calls it once at load.
 *
 *   1. F1 built-ins: table_count_snapshot (daily), form_limits_prune (hourly)
 *   2. content: scheduled_publish and cache_purge (every tick), so a publish lands before its purge is sent
 *   3. audience, daily: analytics_refresh, visits_refresh, beacon_rollup (no-op unless BEACON_SAMPLE_RATE > 0), media_version_prune
 */
export function registerAdminJobs(): void {
  registerBuiltinJobs();

  registerJob('scheduled_publish', 'every_run', async ({ env, now }) => {
    const r = await runScheduled(env, now);
    const rows = r.published.length + r.unpublished.length + r.cleared.length;
    return { rows, detail: `published ${r.published.length}, unpublished ${r.unpublished.length}, cleared ${r.cleared.length}, skipped ${r.skipped.length}` };
  });
  registerJob('cache_purge', 'every_run', async ({ env, now }) => {
    const r = await processPurgeJobs(env, fetch, now);
    return { rows: r.done + r.retried + r.failed, detail: `done ${r.done}, retried ${r.retried}, failed ${r.failed}` };
  });

  registerJob('analytics_refresh', 'daily', async ({ env, now }) => {
    const r = await refreshAnalytics(env, { now });
    if (r.error) throw new Error(r.error);
    return { rows: r.rows, detail: r.skipped ?? `${r.rows} rows` };
  });
  registerJob('visits_refresh', 'daily', async ({ env, now }) => {
    const r = await refreshVisits(env, { now });
    if (r.error) throw new Error(r.error);
    return { rows: r.rows, detail: r.skipped ?? `${r.rows} rows` };
  });
  registerJob('beacon_rollup', 'daily', async ({ env, now }) => {
    const r = await rollupBeacon(env, { now });
    return { rows: r.rows, detail: r.skipped ?? `${r.rows} rows` };
  });
  registerJob('media_version_prune', 'daily', async ({ env }) => {
    const r = await pruneUnusedVersions(env);
    return { rows: r.pruned, detail: `pruned ${r.pruned}, kept ${r.kept}` };
  });
}

registerAdminJobs();

/** Worker `scheduled` handler for the single cron trigger (budget.cron). */
export const scheduled = opsScheduled;
