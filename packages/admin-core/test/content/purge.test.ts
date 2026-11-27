import { describe, expect, it, vi } from 'vitest';
import { backoffSeconds, PURGE_MAX_ATTEMPTS, processPurgeJobs } from '../../src/modules/content/purge.ts';
import { setup } from './harness.ts';

const ok = () => new Response(JSON.stringify({ success: true }), { status: 200 });
const withToken = (t: Awaited<ReturnType<typeof setup>>) => Object.assign(t.env, { CF_PURGE_TOKEN: 'tok-secret', CF_ZONE_ID: 'zone123', DEMO: '0' });
const job = (t: Awaited<ReturnType<typeof setup>>, tags: string[], at = '2026-11-26T11:00:00.000Z') =>
  t.sql.prepare('INSERT INTO purge_job (purge_job_uuid, cache_tags_json, next_attempt_at_utc) VALUES (?, ?, ?)').run(`01900000-0000-7000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`, JSON.stringify(tags), at);
const state = (t: Awaited<ReturnType<typeof setup>>) => t.one<{ status_code: string; attempts: number; next_attempt_at_utc: string; last_error: string; finished_at_utc: string | null }>('SELECT status_code, attempts, next_attempt_at_utc, last_error, finished_at_utc FROM purge_job');
const NOW = new Date('2026-11-26T12:00:00.000Z');

describe('processPurgeJobs', () => {
  it('sends the tags to the zone API with the token and marks the job done', async () => {
    const t = await setup();
    withToken(t);
    job(t, ['item:abc', 'kind:page']);
    const f = vi.fn(async () => ok());
    expect(await processPurgeJobs(t.env, f as unknown as typeof fetch, NOW)).toEqual({ done: 1, retried: 0, failed: 0 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/zones/zone123/purge_cache');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-secret');
    expect(JSON.parse(init.body as string)).toEqual({ tags: ['item:abc', 'kind:page'] });
    expect(state(t)).toMatchObject({ status_code: 'done', attempts: 1, last_error: '', finished_at_utc: NOW.toISOString() });
  });

  it('a failure stays pending with a later next attempt and never stores the response body', async () => {
    const t = await setup();
    withToken(t);
    job(t, ['item:abc']);
    const f = vi.fn(async () => new Response('account 999 secret detail', { status: 500 }));
    expect(await processPurgeJobs(t.env, f as unknown as typeof fetch, NOW)).toEqual({ done: 0, retried: 1, failed: 0 });
    const s = state(t);
    expect(s).toMatchObject({ status_code: 'pending', attempts: 1, last_error: 'http_500' });
    expect(s.next_attempt_at_utc).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    // not due yet: nothing is sent
    expect(await processPurgeJobs(t.env, f as unknown as typeof fetch, new Date(NOW.getTime() + 30_000))).toEqual({ done: 0, retried: 0, failed: 0 });
    expect(f).toHaveBeenCalledTimes(1);
    // due again: backoff doubles
    await processPurgeJobs(t.env, f as unknown as typeof fetch, new Date(NOW.getTime() + 61_000));
    expect(state(t).attempts).toBe(2);
    expect(state(t).next_attempt_at_utc).toBe(new Date(NOW.getTime() + 61_000 + 120_000).toISOString());
  });

  it('a network error and an API refusal are retried; the job fails after the last attempt', async () => {
    const t = await setup();
    withToken(t);
    job(t, ['a']);
    await processPurgeJobs(t.env, (async () => { throw new Error('boom'); }) as unknown as typeof fetch, NOW);
    expect(state(t).last_error).toBe('network_error');
    t.sql.prepare('UPDATE purge_job SET attempts = ?, next_attempt_at_utc = ?').run(PURGE_MAX_ATTEMPTS - 1, '2026-11-26T11:00:00.000Z');
    const refuse = (async () => new Response(JSON.stringify({ success: false }), { status: 200 })) as unknown as typeof fetch;
    expect(await processPurgeJobs(t.env, refuse, NOW)).toEqual({ done: 0, retried: 0, failed: 1 });
    expect(state(t)).toMatchObject({ status_code: 'failed', attempts: PURGE_MAX_ATTEMPTS, last_error: 'api_refused' });
    // failed jobs are never picked up again
    const f = vi.fn(async () => ok());
    await processPurgeJobs(t.env, f as unknown as typeof fetch, new Date(NOW.getTime() + 86_400_000));
    expect(f).not.toHaveBeenCalled();
  });

  it('splits more than 30 tags into several calls and only succeeds when all do', async () => {
    const t = await setup();
    withToken(t);
    job(t, Array.from({ length: 65 }, (_, i) => `item:${i}`));
    const f = vi.fn(async () => ok());
    await processPurgeJobs(t.env, f as unknown as typeof fetch, NOW);
    expect(f.mock.calls.map((c) => JSON.parse(((c as unknown as [string, RequestInit])[1].body as string)).tags.length)).toEqual([30, 30, 5]);
    expect(state(t).status_code).toBe('done');
  });

  it('without a token it keeps the job pending (visible), except in DEMO builds', async () => {
    const t = await setup();
    job(t, ['a']);
    const f = vi.fn(async () => ok());
    await processPurgeJobs(t.env, f as unknown as typeof fetch, NOW);
    expect(f).not.toHaveBeenCalled();
    expect(state(t)).toMatchObject({ status_code: 'pending', last_error: 'purge_not_configured' });
    const d = await setup();
    Object.assign(d.env, { DEMO: '1' });
    job(d, ['a']);
    await processPurgeJobs(d.env, f as unknown as typeof fetch, NOW);
    expect(state(d).status_code).toBe('done');
  });

  it('a job claimed by a crashed run is picked up again after the claim window', async () => {
    const t = await setup();
    withToken(t);
    job(t, ['a']);
    t.sql.prepare("UPDATE purge_job SET status_code = 'running', next_attempt_at_utc = ?").run('2026-11-26T12:04:00.000Z');
    const f = vi.fn(async () => ok());
    await processPurgeJobs(t.env, f as unknown as typeof fetch, NOW);
    expect(f).not.toHaveBeenCalled();
    await processPurgeJobs(t.env, f as unknown as typeof fetch, new Date('2026-11-26T12:10:00.000Z'));
    expect(state(t).status_code).toBe('done');
  });

  it('backoff doubles from one minute and stops at an hour', () => {
    expect([1, 2, 3, 4, 8].map(backoffSeconds)).toEqual([60, 120, 240, 480, 3600]);
  });

  it('publishing queues a job that this runner clears; GET /api/purge-status shows the waiting count', async () => {
    const t = await setup();
    withToken(t);
    const it = await t.create('page', 'Purge me');
    await t.publish(it);
    expect((await t.call('GET', '/api/purge-status')).body).toMatchObject({ pending: 1, failed: [] });
    const item = (await t.call('GET', `/api/content/${it.uuid}`)).body.item;
    expect(item.cache_clearing).toBe(true);
    await processPurgeJobs(t.env, (async () => ok()) as unknown as typeof fetch, new Date(t.clock.now.getTime() + 1000));
    expect((await t.call('GET', `/api/content/${it.uuid}`)).body.item.cache_clearing).toBe(false);
    expect((await t.call('GET', '/api/purge-status')).body.pending).toBe(0);
  });
});
