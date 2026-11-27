import type { AdminModule } from '../../modules.ts';
import { json, paging, route } from '../../data.ts';
import { tableCounts } from './dataHealth.ts';
import { writesPerDay, type OpsEnv } from './env.ts';
import { guard, utcDate } from './util.ts';

/**
 * The single cron (budget.cron, every 5 minutes) calls `scheduled`, which runs the jobs due at that UTC minute.
 * Other modules add work with `registerJob(...)` from their own files; nothing here needs editing.
 */
export const TICK_MINUTES = 5;
/** Hour (UTC) the "daily" jobs run. */
export const DAILY_HOUR_UTC = 3;

/** every_run: each tick. hourly: the first tick of each hour. daily: the first tick of DAILY_HOUR_UTC. Object: first tick at/after that time. */
export type JobWhen = 'every_run' | 'hourly' | 'daily' | { hourUtc?: number; minuteUtc?: number };

export interface JobContext {
  env: OpsEnv;
  now: Date;
  /** D1 writes left today under budget.d1_writes_per_day. Jobs should stop early when it hits 0. */
  remainingWrites: number;
}
/** Return the number of rows written (or { rows, detail }). A throw is recorded as an error run. */
export type JobFn = (ctx: JobContext) => Promise<number | { rows: number; detail?: string } | void> | number | { rows: number; detail?: string } | void;

interface Job {
  name: string;
  when: JobWhen;
  fn: JobFn;
}
const registry = new Map<string, Job>();

export function registerJob(name: string, when: JobWhen, fn: JobFn): void {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`bad job name: ${name}`);
  registry.set(name, { name, when, fn });
}

export function isDue(when: JobWhen, now: Date): boolean {
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  if (when === 'every_run') return true;
  if (when === 'hourly') return m < TICK_MINUTES;
  if (when === 'daily') return h === DAILY_HOUR_UTC && m < TICK_MINUTES;
  const start = when.minuteUtc ?? 0;
  return (when.hourUtc === undefined || when.hourUtc === h) && m >= start && m < start + TICK_MINUTES;
}

export interface JobOutcome {
  job: string;
  status: 'ok' | 'error' | 'skipped';
  rows_written: number;
  detail: string;
}

async function readMeter(env: OpsEnv, today: string): Promise<number> {
  const rows = (await env.DB.prepare("SELECT meta_code, value_text FROM meta WHERE meta_code IN ('writes_today', 'writes_date')").all<{ meta_code: string; value_text: string | null }>()).results;
  const get = (k: string) => rows.find((r) => r.meta_code === k)?.value_text ?? null;
  return get('writes_date') === today ? Number(get('writes_today')) || 0 : 0;
}

async function writeMeter(env: OpsEnv, today: string, used: number): Promise<void> {
  const up = "INSERT INTO meta (meta_code, value_text) VALUES (?, ?) ON CONFLICT (meta_code) DO UPDATE SET value_text = excluded.value_text, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  await env.DB.batch([env.DB.prepare(up).bind('writes_date', today), env.DB.prepare(up).bind('writes_today', String(used))]);
}

/** Per-run overhead in the meter: job_run insert + update, plus the 2 meta upserts. */
const OVERHEAD = 4;

/** Run every job due at `now`, in registration order. Starts nothing new once the day's write ceiling is reached. */
export async function runDueJobs(env: OpsEnv, now: Date): Promise<JobOutcome[]> {
  const due = [...registry.values()].filter((j) => isDue(j.when, now));
  const out: JobOutcome[] = [];
  if (!due.length) return out;
  const today = utcDate(now);
  const limit = writesPerDay(env);
  let used = await readMeter(env, today);
  for (const job of due) {
    if (used >= limit) {
      await env.DB.prepare("INSERT INTO job_run (job_code, status_code, detail_text, started_at_utc, finished_at_utc) VALUES (?, 'skipped', ?, ?, ?)").bind(job.name, `row ceiling reached (${used}/${limit} writes today)`, now.toISOString(), now.toISOString()).run();
      used += 1;
      out.push({ job: job.name, status: 'skipped', rows_written: 0, detail: 'row ceiling' });
      continue;
    }
    const started = await env.DB.prepare("INSERT INTO job_run (job_code, started_at_utc) VALUES (?, ?)").bind(job.name, now.toISOString()).run();
    const runKey = started.meta.last_row_id;
    let status: 'ok' | 'error' = 'ok';
    let rows = 0;
    let detail = '';
    try {
      const r = await job.fn({ env, now, remainingWrites: Math.max(0, limit - used - OVERHEAD) });
      if (typeof r === 'number') rows = r;
      else if (r) ((rows = r.rows), (detail = r.detail ?? ''));
    } catch (e) {
      status = 'error';
      detail = (e instanceof Error ? e.message : 'unknown error').slice(0, 500);
    }
    await env.DB.prepare('UPDATE job_run SET status_code = ?, rows_written = ?, detail_text = ?, finished_at_utc = ? WHERE job_run_key = ?').bind(status, Math.max(0, Math.floor(rows)), detail, new Date().toISOString(), runKey).run();
    used += Math.max(0, Math.floor(rows)) + OVERHEAD;
    out.push({ job: job.name, status, rows_written: rows, detail });
  }
  await writeMeter(env, today, used);
  return out;
}

/** Worker `scheduled` handler: wire it to the one cron trigger. */
export async function scheduled(event: { scheduledTime: number }, env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
  const run = runDueJobs(env as OpsEnv, new Date(event.scheduledTime)).then(() => undefined);
  ctx.waitUntil(run.catch((e) => console.error('jobs: dispatcher failed', e instanceof Error ? e.message : 'unknown')));
  await run.catch(() => undefined);
}

/** Clears the registry and registers F1's built-in jobs. Call first so the order of everything after it is explicit. */
export function registerBuiltinJobs(): void {
  registry.clear();
  // Nightly row counts per table: the data-health trend. Upserts, so a re-run is harmless.
  registerJob('table_count_snapshot', 'daily', async ({ env, now, remainingWrites }) => {
    const counts = Object.entries(await tableCounts(env.DB));
    const date = utcDate(now);
    const take = counts.slice(0, Math.max(0, remainingWrites));
    if (take.length) {
      await env.DB.batch(
        take.map(([t, n]) =>
          env.DB.prepare('INSERT INTO table_count_snapshot (snapshot_date, table_name, row_count) VALUES (?, ?, ?) ON CONFLICT (snapshot_date, table_name) DO UPDATE SET row_count = excluded.row_count').bind(date, t, n),
        ),
      );
    }
    return { rows: take.length, detail: take.length < counts.length ? `stopped at write ceiling (${take.length}/${counts.length} tables)` : `${take.length} tables` };
  });
  // Form rate-limit windows older than a day are dead weight.
  registerJob('form_limits_prune', 'hourly', async ({ env, now }) => {
    const r = await env.DB.prepare('DELETE FROM form_limits WHERE window_start_epoch_s < ?').bind(Math.floor(now.getTime() / 1000) - 86400).run();
    return r.meta.changes ?? 0;
  });
}
registerBuiltinJobs();

/** Tests: drop everything registered and restore the built-in jobs. */
export function resetJobsForTest(): void {
  registerBuiltinJobs();
}

/** GET /api/jobs: registered jobs and recent runs, newest first. */
export const jobs: AdminModule = async (req, env, _ctx, actor) => {
  const url = new URL(req.url);
  const seg = route(url.pathname, 'jobs');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const { limit, cursor } = paging(url);
  const rows = (
    await (env as OpsEnv).DB
      .prepare(`SELECT job_run_key, job_code, status_code, rows_written, detail_text, started_at_utc, finished_at_utc FROM job_run${cursor !== null ? ' WHERE job_run_key < ?' : ''} ORDER BY job_run_key DESC LIMIT ?`)
      .bind(...(cursor !== null ? [cursor] : []), limit + 1)
      .all<{ job_run_key: number }>()
  ).results;
  const page = rows.slice(0, limit);
  return json({
    ok: true,
    registered: [...registry.values()].map((j) => ({ job: j.name, when: j.when })),
    items: page,
    next_cursor: rows.length > limit ? String(page[page.length - 1]!.job_run_key) : null,
  });
};
