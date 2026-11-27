import { describe, expect, it, vi } from 'vitest';
import { ACTOR, jsonOf, rig, useFakes } from './setup.ts';
import { isDue, registerJob, runDueJobs, scheduled } from '../../src/modules/ops/jobs.ts';

useFakes();
const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00.000Z`);
const runs = (sql: Awaited<ReturnType<typeof rig>>['sql']) => sql.prepare('SELECT job_code, status_code, rows_written FROM job_run ORDER BY job_run_key').all() as { job_code: string; status_code: string; rows_written: number }[];

describe('time selection', () => {
  it('isDue per rule', () => {
    expect(isDue('every_run', at('12:35'))).toBe(true);
    expect(isDue('hourly', at('12:00'))).toBe(true);
    expect(isDue('hourly', at('12:04'))).toBe(true);
    expect(isDue('hourly', at('12:05'))).toBe(false);
    expect(isDue('daily', at('03:00'))).toBe(true);
    expect(isDue('daily', at('04:00'))).toBe(false);
    expect(isDue({ hourUtc: 6, minuteUtc: 30 }, at('06:30'))).toBe(true);
    expect(isDue({ hourUtc: 6, minuteUtc: 30 }, at('06:25'))).toBe(false);
    expect(isDue({ hourUtc: 6, minuteUtc: 30 }, at('07:30'))).toBe(false);
    expect(isDue({ minuteUtc: 15 }, at('09:15'))).toBe(true);
  });

  it('a mid-hour tick runs nothing and writes nothing', async () => {
    const r = await rig();
    expect(await runDueJobs(r.env, at('12:35'))).toEqual([]);
    expect(runs(r.sql)).toEqual([]);
    expect((r.sql.prepare('SELECT count(*) n FROM meta').get() as { n: number }).n).toBe(0);
  });
});

describe('built-in jobs', () => {
  it('03:00 runs the nightly snapshot and the hourly prune; job_run rows written', async () => {
    const r = await rig();
    const out = await runDueJobs(r.env, at('03:00'));
    expect(out.map((o) => [o.job, o.status])).toEqual([['table_count_snapshot', 'ok'], ['form_limits_prune', 'ok']]);
    const snap = r.sql.prepare("SELECT count(*) n FROM table_count_snapshot WHERE snapshot_date = '2026-11-26'").get() as { n: number };
    expect(snap.n).toBeGreaterThan(10);
    expect(runs(r.sql)[0]).toMatchObject({ job_code: 'table_count_snapshot', status_code: 'ok', rows_written: snap.n });
    const done = r.sql.prepare('SELECT finished_at_utc FROM job_run').all() as { finished_at_utc: string | null }[];
    expect(done.every((d) => d.finished_at_utc)).toBe(true);
  });

  it('snapshot is idempotent for the same day', async () => {
    const r = await rig();
    await runDueJobs(r.env, at('03:00'));
    const n1 = (r.sql.prepare('SELECT count(*) n FROM table_count_snapshot').get() as { n: number }).n;
    await runDueJobs(r.env, at('03:00'));
    expect((r.sql.prepare('SELECT count(*) n FROM table_count_snapshot').get() as { n: number }).n).toBe(n1);
  });

  it('hourly prune deletes only windows older than a day', async () => {
    const r = await rig();
    const now = Math.floor(at('12:00').getTime() / 1000);
    const h = (c: string) => c.repeat(64);
    r.sql.prepare('INSERT INTO form_limits VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1)').run(h('a'), now - 90000, h('b'), now - 3600, h('c'), now - 86000);
    const out = await runDueJobs(r.env, at('12:00'));
    expect(out).toEqual([{ job: 'form_limits_prune', status: 'ok', rows_written: 1, detail: '' }]);
    expect((r.sql.prepare('SELECT count(*) n FROM form_limits').get() as { n: number }).n).toBe(2);
  });
});

describe('registry, meter and ceiling', () => {
  it('registerJob adds work from another module; errors are recorded, not thrown', async () => {
    const r = await rig();
    registerJob('later_a', 'every_run', () => 3);
    registerJob('later_b', 'every_run', () => {
      throw new Error('kaput');
    });
    registerJob('later_c', { hourUtc: 5 }, () => ({ rows: 1, detail: 'hi' }));
    const out = await runDueJobs(r.env, at('12:10'));
    expect(out.map((o) => [o.job, o.status, o.rows_written])).toEqual([['later_a', 'ok', 3], ['later_b', 'error', 0]]);
    expect(r.sql.prepare("SELECT detail_text FROM job_run WHERE job_code = 'later_b'").get()).toEqual({ detail_text: 'kaput' });
    expect(() => registerJob('Bad Name', 'hourly', () => 0)).toThrow();
  });

  it('meters writes in meta (writes_today / writes_date) and resets on a new day', async () => {
    const r = await rig();
    registerJob('w', 'every_run', () => 10);
    await runDueJobs(r.env, at('12:10'));
    const get = () => Object.fromEntries((r.sql.prepare("SELECT meta_code k, value_text v FROM meta WHERE meta_code LIKE 'writes_%'").all() as { k: string; v: string }[]).map((x) => [x.k, x.v]));
    expect(get()).toEqual({ writes_date: '2026-11-26', writes_today: '14' });
    await runDueJobs(r.env, at('12:15'));
    expect(get().writes_today).toBe('28');
    await runDueJobs(r.env, new Date('2026-11-27T12:10:00Z'));
    expect(get()).toEqual({ writes_date: '2026-11-27', writes_today: '14' });
  });

  it('stops starting new work past the ceiling and records skipped runs', async () => {
    const r = await rig({ BUDGET_D1_WRITES_PER_DAY: '20' });
    const second = vi.fn(() => 1);
    registerJob('big', 'every_run', () => 30);
    registerJob('after', 'every_run', second);
    const out = await runDueJobs(r.env, at('12:10'));
    expect(out.map((o) => [o.job, o.status])).toEqual([['big', 'ok'], ['after', 'skipped']]);
    expect(second).not.toHaveBeenCalled();
    expect(runs(r.sql)).toEqual([{ job_code: 'big', status_code: 'ok', rows_written: 30 }, { job_code: 'after', status_code: 'skipped', rows_written: 0 }]);
    // Next tick: the day is already over budget, so nothing runs.
    const again = await runDueJobs(r.env, at('12:15'));
    expect(again.every((o) => o.status === 'skipped')).toBe(true);
    expect(second).not.toHaveBeenCalled();
  });

  it('snapshot job stops at the ceiling instead of overrunning', async () => {
    const r = await rig({ BUDGET_D1_WRITES_PER_DAY: '14' });
    const out = await runDueJobs(r.env, at('03:00'));
    const snap = out.find((o) => o.job === 'table_count_snapshot')!;
    expect(snap.rows_written).toBe(10);
    expect(snap.detail).toContain('stopped at write ceiling');
  });

  it('scheduled() takes the cron event time and awaits the run', async () => {
    const r = await rig();
    registerJob('cron_job', 'every_run', () => 2);
    const waits: Promise<unknown>[] = [];
    await scheduled({ scheduledTime: at('12:10').getTime() }, r.env, { waitUntil: (p) => void waits.push(p) });
    await Promise.all(waits);
    expect(runs(r.sql).map((x) => x.job_code)).toEqual(['cron_job']);
  });
});

describe('GET /api/jobs', () => {
  it('lists registered jobs and recent runs newest first; empty is fine', async () => {
    const r = await rig();
    const empty = await jsonOf(await r.call('/api/jobs'));
    expect(empty.items).toEqual([]);
    expect(empty.registered.map((j: { job: string }) => j.job)).toEqual(['table_count_snapshot', 'form_limits_prune']);
    registerJob('z', 'every_run', () => 1);
    await runDueJobs(r.env, at('12:10'));
    await runDueJobs(r.env, at('12:15'));
    const body = await jsonOf(await r.call('/api/jobs?limit=1'));
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ job_code: 'z', status_code: 'ok' });
    expect(body.next_cursor).not.toBeNull();
    void ACTOR;
  });
});
