import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
vi.mock('../src/modules/content/index.ts', async (orig) => ({
  ...(await orig<typeof import('../src/modules/content/index.ts')>()),
  runScheduled: vi.fn(async () => (calls.push('runScheduled'), { published: ['a'], unpublished: [], cleared: [], skipped: [] })),
  processPurgeJobs: vi.fn(async () => (calls.push('processPurgeJobs'), { done: 2, retried: 0, failed: 0 })),
}));
vi.mock('../src/modules/audience/index.ts', async (orig) => ({
  ...(await orig<typeof import('../src/modules/audience/index.ts')>()),
  refreshAnalytics: vi.fn(async () => (calls.push('refreshAnalytics'), { ok: true, configured: true, rows: 5, capped: false })),
  refreshVisits: vi.fn(async () => (calls.push('refreshVisits'), { ok: true, configured: true, days: [], rows: 3 })),
  rollupBeacon: vi.fn(async () => (calls.push('rollupBeacon'), { ok: true, skipped: 'off' as const, rows: 0 })),
  pruneUnusedVersions: vi.fn(async () => (calls.push('pruneUnusedVersions'), { pruned: 1, kept: 4 })),
}));

import { freshDb } from './helpers.ts';
import { registerAdminJobs, scheduled } from '../src/jobs.ts';
import type { AdminEnv } from '../src/env.ts';

const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00.000Z`).getTime();
const waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };

async function tick(time: string) {
  const { db, sql } = await freshDb();
  calls.length = 0;
  await scheduled({ scheduledTime: at(time) }, { DB: db } as unknown as AdminEnv, ctx);
  await Promise.all(waits);
  const runs = sql.prepare('SELECT job_code, status_code, rows_written, detail_text FROM job_run ORDER BY job_run_key').all() as { job_code: string; status_code: string; rows_written: number; detail_text: string }[];
  return { calls: [...calls], runs };
}

describe('scheduled', () => {
  beforeEach(() => registerAdminJobs());

  it('a mid-day tick runs only the every-run jobs, content first', async () => {
    const r = await tick('12:10');
    expect(r.calls).toEqual(['runScheduled', 'processPurgeJobs']);
    expect(r.runs.map((x) => [x.job_code, x.status_code, x.rows_written])).toEqual([
      ['scheduled_publish', 'ok', 1],
      ['cache_purge', 'ok', 2],
    ]);
  });

  it('the first tick of the daily hour runs built-ins, content and the daily audience jobs in registration order', async () => {
    const r = await tick('03:00');
    expect(r.calls).toEqual(['runScheduled', 'processPurgeJobs', 'refreshAnalytics', 'refreshVisits', 'rollupBeacon', 'pruneUnusedVersions']);
    expect(r.runs.map((x) => x.job_code)).toEqual([
      'table_count_snapshot',
      'form_limits_prune',
      'scheduled_publish',
      'cache_purge',
      'analytics_refresh',
      'visits_refresh',
      'beacon_rollup',
      'media_version_prune',
    ]);
    expect(r.runs.every((x) => x.status_code === 'ok')).toBe(true);
    expect(r.runs.find((x) => x.job_code === 'beacon_rollup')!.detail_text).toBe('off');
  });

  it('registering twice does not duplicate jobs', async () => {
    registerAdminJobs();
    const r = await tick('03:00');
    expect(r.runs.filter((x) => x.job_code === 'cache_purge')).toHaveLength(1);
  });
});
