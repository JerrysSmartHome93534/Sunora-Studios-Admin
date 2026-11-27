import { describe, expect, it } from 'vitest';
import { NOW, jsonOf, rig, useFakes } from './setup.ts';

const { fetchMock } = useFakes();
const cf = (requests: number, cpuUs: number, rowsRead: number, rowsWritten: number) =>
  new Response(JSON.stringify({ data: { viewer: { accounts: [{ workers: [{ sum: { requests: requests - 1, cpuTimeUs: cpuUs / 2 } }, { sum: { requests: 1, cpuTimeUs: cpuUs / 2 } }], d1: [{ sum: { rowsRead, rowsWritten } }] }] } } }), { status: 200 });
const cfEnv = { CF_API_TOKEN: 'tok', CF_ACCOUNT_ID: 'acc' };

describe('budget', () => {
  it('not configured without a token: no Cloudflare call, purge counts still shown', async () => {
    const r = await rig();
    r.sql.prepare("INSERT INTO purge_job (purge_job_uuid, cache_tags_json, status_code) VALUES ('01900000-0000-7000-8000-000000000001', '[\"a\"]', 'pending')").run();
    const b = await jsonOf(await r.call('/api/budget'));
    expect(b).toMatchObject({ ok: true, configured: false, warn: false, items: [], purge: { pending: 1, failed: 0 } });
    expect(b.message).toContain('not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('under 70%: fractions computed, no warning', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockResolvedValue(cf(1_000_000, 3_000_000_000, 2_500_000_000, 5_000_000));
    const b = await jsonOf(await r.call('/api/budget'));
    expect(b.warn).toBe(false);
    const by = Object.fromEntries(b.items.map((i: { code: string }) => [i.code, i]));
    expect(by.worker_requests).toMatchObject({ used: 1_000_000, fraction: 0.1, warn: false });
    expect(by.worker_cpu_ms.used).toBe(3_000_000);
    expect(by.d1_rows_written.fraction).toBeCloseTo(0.1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' });
  });

  it('warns at exactly 70% of any allowance', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockResolvedValue(cf(7_000_000, 0, 0, 0));
    const b = await jsonOf(await r.call('/api/budget'));
    expect(b.warn).toBe(true);
    expect(b.items.filter((i: { warn: boolean }) => i.warn).map((i: { code: string }) => i.code)).toEqual(['worker_requests']);
  });

  it('just under 70% does not warn; BUDGET_WARN_AT override applies', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockResolvedValue(cf(6_999_999, 0, 0, 0));
    expect((await jsonOf(await r.call('/api/budget'))).warn).toBe(false);
    const r2 = await rig({ ...cfEnv, BUDGET_WARN_AT: '0.5' });
    fetchMock.mockResolvedValue(cf(5_000_000, 0, 0, 0));
    expect((await jsonOf(await r2.call('/api/budget'))).warn).toBe(true);
  });

  it('caches for 10 minutes in meta; ?refresh=1 and expiry refetch', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockResolvedValue(cf(1, 0, 0, 0));
    await r.call('/api/budget');
    const second = await jsonOf(await r.call('/api/budget'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.cached_at).toBe(NOW.toISOString());
    expect((r.sql.prepare("SELECT count(*) n FROM meta WHERE meta_code = 'budget_cache'").get() as { n: number }).n).toBe(1);
    await r.call('/api/budget?refresh=1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    r.sql.prepare("UPDATE meta SET value_text = json_set(value_text, '$.at_ms', ?) WHERE meta_code = 'budget_cache'").run(NOW.getTime() - 11 * 60 * 1000);
    await r.call('/api/budget');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('Cloudflare failure: error shown, not cached, no 500', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockResolvedValue(new Response('{"errors":[{"message":"bad"}]}', { status: 400 }));
    const b = await jsonOf(await r.call('/api/budget'));
    expect(b).toMatchObject({ configured: true, error: 'cloudflare_unavailable', warn: false });
    expect((r.sql.prepare("SELECT count(*) n FROM meta WHERE meta_code = 'budget_cache'").get() as { n: number }).n).toBe(0);
    fetchMock.mockRejectedValue(new Error('net'));
    expect((await jsonOf(await r.call('/api/budget'))).error).toBe('cloudflare_unavailable');
  });

  it('reports this project\'s D1 write meter', async () => {
    const r = await rig({ BUDGET_D1_WRITES_PER_DAY: '1000' });
    r.sql.prepare("INSERT INTO meta (meta_code, value_text) VALUES ('writes_date', '2026-11-26'), ('writes_today', '250')").run();
    expect((await jsonOf(await r.call('/api/budget'))).d1_writes_today).toEqual({ used: 250, limit: 1000, date: '2026-11-26' });
  });

  it('overview shows the warning summary', async () => {
    const r = await rig(cfEnv);
    fetchMock.mockImplementation(async (url) => (String(url).includes('graphql') ? cf(8_000_000, 0, 0, 0) : new Response('{}')));
    const b = await jsonOf(await r.call('/api/overview'));
    expect(b.budget).toMatchObject({ configured: true, warn: true, worst: { code: 'worker_requests' } });
  });
});
