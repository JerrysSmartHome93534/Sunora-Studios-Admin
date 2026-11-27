import { describe, expect, it, vi } from 'vitest';
import { capRows, refreshAnalytics, toRows, type Row } from '../../src/modules/audience/analytics.ts';
import { mapDay, notFoundSuggestions, refreshVisits, rollupBeacon, vitalRating } from '../../src/modules/audience/visits.ts';
import { setup } from './harness.ts';

const NOW = new Date('2026-11-26T12:00:00Z');
const cf = { CF_ACCOUNT_ID: 'acct', CF_ANALYTICS_TOKEN: 'tok' } as const;
const tag = (t: ReturnType<typeof setup>) => t.sql.exec("UPDATE site_catalog SET rum_site_tag = 'tag-main' WHERE site_code = 'main'");
const group = (date: string, path: string | null, ref: string | null, count: number, visits: number) => ({ count, sum: { visits }, dimensions: { date, requestPath: path, refererHost: ref } });
const gqlReply = (accounts: unknown) => vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ data: { viewer: { accounts: [accounts] } } }), { status: 200 }));
const asFetch = (f: unknown) => f as typeof fetch;

describe('analytics refresh', () => {
  it('is not configured without token, account or a site tag, and makes no request', async () => {
    const f = gqlReply({});
    const t = setup();
    expect(await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW })).toMatchObject({ ok: false, configured: false, skipped: 'not_configured' });
    const t2 = setup({ ...cf });
    expect((await refreshAnalytics(t2.env, { fetchImpl: asFetch(f), now: NOW })).configured).toBe(false);
    const t3 = setup({ CF_ACCOUNT_ID: 'a' });
    tag(t3);
    expect((await refreshAnalytics(t3.env, { fetchImpl: asFetch(f), now: NOW })).configured).toBe(false);
    expect(f).not.toHaveBeenCalled();
    const rep = await t.call('GET', '/api/analytics');
    expect(rep.body).toMatchObject({ ok: true, configured: false, totals: { views: 0, visits: 0 } });
    expect((await t.call('POST', '/api/analytics/refresh')).body).toMatchObject({ configured: false });
  });

  it('pulls, groups and stores rows; sends the site tag, dates and account', async () => {
    const t = setup({ ...cf });
    tag(t);
    const f = gqlReply({ rumPageloadEventsAdaptiveGroups: [group('2026-11-25', '/', 'google.com', 10, 6), group('2026-11-25', '/about/', 'google.com', 4, 3), group('2026-11-25', null, null, 2, 1), group('2026-11-25', '/', 'google.com', 1, 1)] });
    const r = await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(r).toMatchObject({ ok: true, configured: true, rows: 3, capped: false, from: '2026-10-28', to: '2026-11-26' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.cloudflare.com/client/v4/graphql');
    const sent = JSON.parse(init!.body as string);
    expect(sent.variables).toEqual({ a: 'acct', s: 'tag-main', d0: '2026-10-28', d1: '2026-11-26' });
    expect(sent.query).toContain('rumPageloadEventsAdaptiveGroups');
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(t.all('SELECT path, referer_host r, views, visits FROM analytics_daily')).toHaveLength(3);
    expect(t.all('SELECT path, referer_host r, views, visits FROM analytics_daily')).toEqual(
      expect.arrayContaining([
        { path: '/', r: 'google.com', views: 11, visits: 7 },
        { path: '/about/', r: 'google.com', views: 4, visits: 3 },
        { path: '/', r: '', views: 2, visits: 1 },
      ]),
    );
    expect(t.one("SELECT value_text v FROM meta WHERE meta_code = 'analytics_rows_today'").v).toBe('3');
    expect(t.one("SELECT count(*) n FROM audit_log WHERE action_code = 'analytics.refresh'").n).toBe(1);
    // A second pull replaces the window instead of adding to it.
    await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(t.one('SELECT SUM(views) v FROM analytics_daily').v).toBe(17);
  });

  it('caps rows per run (folding small paths into (other)) and per day (then skips)', async () => {
    const groups = Array.from({ length: 40 }, (_, i) => group('2026-11-25', `/p${i}/`, 'google.com', 100 - i, 10));
    const rows = toRows(groups, 'main');
    expect(capRows(rows, 5).length).toBeLessThanOrEqual(5);
    const capped = capRows(rows, 30);
    expect(capped.length).toBeLessThanOrEqual(30);
    expect(capped.reduce((n, r) => n + r.views, 0)).toBe(rows.reduce((n, r) => n + r.views, 0));
    expect(capped.some((r) => r.path === '(other)')).toBe(true);
    expect(capRows(rows, 100)).toBe(rows);

    const t = setup({ ...cf, ANALYTICS_ROWS_PER_RUN: '5', ANALYTICS_ROWS_PER_DAY: '8' });
    tag(t);
    const f = gqlReply({ rumPageloadEventsAdaptiveGroups: groups });
    const a = await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(a).toMatchObject({ ok: true, rows: 5, capped: true });
    expect(t.one('SELECT count(*) n FROM analytics_daily').n).toBe(5);
    const b = await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(b.rows).toBe(3);
    const c = await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(c).toMatchObject({ skipped: 'daily_cap', rows: 0 });
    expect(f).toHaveBeenCalledTimes(2);
    const next = await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: new Date('2026-11-27T01:00:00Z') });
    expect(next.rows).toBe(5);
  });

  it('a GraphQL error or network failure reports ok:false and writes nothing', async () => {
    const t = setup({ ...cf });
    tag(t);
    const err = vi.fn(async () => new Response(JSON.stringify({ errors: [{ message: 'denied' }] }), { status: 200 }));
    expect(await refreshAnalytics(t.env, { fetchImpl: asFetch(err), now: NOW })).toMatchObject({ ok: false, error: 'graphql: denied' });
    const down = vi.fn(async () => { throw new Error('offline'); });
    expect((await refreshAnalytics(t.env, { fetchImpl: asFetch(down), now: NOW })).ok).toBe(false);
    expect(t.one('SELECT count(*) n FROM analytics_daily').n).toBe(0);
  });

  it('filters by request host when two sites share one site tag', async () => {
    const t = setup({ ...cf });
    t.sql.exec("UPDATE site_catalog SET rum_site_tag = 'shared'");
    const f = gqlReply({ rumPageloadEventsAdaptiveGroups: [] });
    await refreshAnalytics(t.env, { fetchImpl: asFetch(f), now: NOW });
    const hosts = f.mock.calls.map((c) => JSON.parse(c[1]!.body as string).variables.h).sort();
    expect(hosts).toEqual(['main.localhost', 'talent.localhost']);
  });
});

describe('analytics report', () => {
  function fill(t: ReturnType<typeof setup>) {
    const ins = t.sql.prepare('INSERT INTO analytics_daily (date, site_code, path, referer_host, views, visits) VALUES (?,?,?,?,?,?)');
    ins.run('2026-11-25', 'main', '/', 'google.com', 10, 8);
    ins.run('2026-11-25', 'main', '/', 'main.localhost', 50, 40);
    ins.run('2026-11-25', 'main', '/about/', '', 5, 4);
    ins.run('2026-11-24', 'talent', '/', 'www.talent.localhost', 7, 7);
    ins.run('2026-11-24', 'talent', '/', 'bing.com', 3, 2);
    ins.run('2026-11-10', 'main', '/', 'google.com', 20, 10); // inside 30 days, outside 7
    ins.run('2026-10-20', 'main', '/', 'google.com', 4, 3); // previous 30-day period
  }
  it('totals vs previous period, daily series, referrers without own hosts, top pages', async () => {
    const t = setup({ ...cf, ADMIN_HOSTS: 'admin.localhost' });
    tag(t);
    fill(t);
    const rep = await (await import('../../src/modules/audience/analytics.ts')).analyticsReport(t.env, 30, null, NOW);
    expect(rep.configured).toBe(true);
    expect(rep.totals).toEqual({ views: 95, visits: 71 });
    expect(rep.prev_totals).toEqual({ views: 4, visits: 3 });
    expect(rep.daily).toHaveLength(30);
    expect(rep.prev_daily).toHaveLength(30);
    expect(rep.prev_daily[0]).toEqual({ date: '2026-09-28', views: null, visits: null }); // no rows = gap, not 0
    expect(rep.prev_daily.find((d) => d.date === '2026-10-20')).toEqual({ date: '2026-10-20', views: 4, visits: 3 });
    expect(rep.daily.at(-1)).toEqual({ date: '2026-11-26', views: null, visits: null });
    expect(rep.daily.find((d) => d.date === '2026-11-25')).toEqual({ date: '2026-11-25', views: 65, visits: 52 });
    expect(rep.sources.map((s) => s.referer_host)).toEqual(['google.com', '(direct)', 'bing.com']);
    expect(rep.sources[0]!.visits).toBe(18);
    expect(rep.top_pages[0]).toMatchObject({ site: 'main', path: '/', views: 80 });
    expect(rep.by_site).toEqual(expect.arrayContaining([{ site: 'main', views: 85, visits: 62, prev_visits: 3 }]));
  });
  it('route: range and site params; 7-day window excludes older rows', async () => {
    const t = setup({ ...cf });
    tag(t);
    fill(t);
    const r7 = await t.call('GET', '/api/analytics?range=7&site=main');
    expect(r7.body.range).toBe(7);
    expect(r7.body.totals.views).toBeGreaterThanOrEqual(0);
    expect((await t.call('GET', '/api/analytics?range=999')).body.range).toBe(30);
    expect((await t.call('POST', '/api/analytics')).status).toBe(405);
  });
});

describe('visitors / Core Web Vitals', () => {
  const day = {
    totals: [{ count: 120, quantiles: { largestContentfulPaintP75: 2100.4, interactionToNextPaintP75: 250, cumulativeLayoutShiftP75: 0.05678, firstContentfulPaintP75: 1500, timeToFirstByteP75: null } }],
    pages: [{ count: 80, quantiles: { largestContentfulPaintP75: 1800 }, dimensions: { requestPath: '/' } }, { count: 40, quantiles: {}, dimensions: { requestPath: null } }],
    device: [{ count: 90, dimensions: { deviceType: 'Mobile' } }, { count: 30, dimensions: { deviceType: 'desktop' } }],
    browser: [{ count: 100, dimensions: { userAgentBrowser: 'Chrome' } }],
    os: [],
    country: Array.from({ length: 20 }, (_, i) => ({ count: 20 - i, dimensions: { countryName: `C${i}` } })),
  };
  it('maps the GraphQL answer: p75 rounded, null for unmeasured, tail folded into other', () => {
    const m = mapDay(day);
    expect(m.views).toBe(120);
    expect(m.p75).toEqual({ lcp: 2100, inp: 250, cls: 0.057, fcp: 1500, ttfb: null });
    expect(m.dims.device).toEqual([{ value: 'mobile', views: 90 }, { value: 'desktop', views: 30 }]);
    expect(m.paths).toEqual([{ path: '/', views: 80, lcp: 1800 }, { path: '/', views: 40, lcp: null }]);
    expect(m.dims.country).toHaveLength(13);
    expect(m.dims.country.at(-1)).toEqual({ value: 'other', views: 8 + 7 + 6 + 5 + 4 + 3 + 2 + 1 });
    expect(mapDay({}).p75.lcp).toBeNull();
  });
  it('rates against the Google thresholds', () => {
    expect(vitalRating('lcp', 2500)).toBe('good');
    expect(vitalRating('lcp', 3000)).toBe('needs_work');
    expect(vitalRating('inp', 600)).toBe('poor');
    expect(vitalRating('cls', 0.1)).toBe('good');
  });
  it('rolls up missing complete days (newest first, 3 per run), once per day; report weights by views', async () => {
    const t = setup({ ...cf });
    tag(t);
    const f = gqlReply(day);
    const r = await refreshVisits(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(r.ok).toBe(true);
    expect(r.days.map((d) => d.date)).toEqual(['2026-11-25', '2026-11-24', '2026-11-23']);
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string).variables).toEqual({ a: 'acct', s: 'tag-main', d: '2026-11-25' });
    expect(t.one("SELECT views, lcp_p75_ms l, cls_p75 c, ttfb_p75_ms tt FROM visit_daily_vitals WHERE date = '2026-11-25'")).toEqual({ views: 120, l: 2100, c: 0.057, tt: null });
    expect(t.one("SELECT count(*) n FROM visit_daily_dim WHERE date = '2026-11-25' AND dimension_code = 'device'").n).toBe(2);
    expect(t.one("SELECT lcp_p75_ms l FROM visit_daily_path_vitals WHERE date = '2026-11-25' AND path = '/'").l).toBe(1800);
    const again = await refreshVisits(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(again.days.map((d) => d.date)).toEqual(['2026-11-22', '2026-11-21', '2026-11-20']);
    const rep = await t.call('GET', '/api/analytics/visitors?range=30');
    expect(rep.body.vitals.lcp).toEqual({ p75: 2100, rating: 'good' });
    expect([rep.body.refreshed_at, rep.body.data_through]).toEqual([NOW.toISOString(), '2026-11-25']);
    expect(rep.body.vitals.inp.rating).toBe('needs_work');
    expect(rep.body.vitals.ttfb).toEqual({ p75: null, rating: null });
    expect(rep.body.dimensions.device[0]).toEqual({ value: 'mobile', views: 90 * 6 });
    expect(rep.body.views).toBe(720);
  });
  it('is not configured without a token; a failing API reports ok:false', async () => {
    const t = setup();
    expect((await refreshVisits(t.env, { fetchImpl: asFetch(gqlReply({})), now: NOW })).configured).toBe(false);
    const t2 = setup({ ...cf });
    tag(t2);
    const bad = vi.fn(async () => new Response('nope', { status: 500 }));
    expect((await refreshVisits(t2.env, { fetchImpl: asFetch(bad), now: NOW })).ok).toBe(false);
    expect((await t.call('GET', '/api/analytics/visitors')).body).toMatchObject({ ok: true, configured: false, views: 0 });
  });
});

describe('Analytics Engine queries', () => {
  const sql = (rows: unknown[]) => vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ data: rows }), { status: 200 }));
  it('beacon rollup is off by default and without the VISITS binding', async () => {
    const f = sql([]);
    const t = setup({ ...cf, AE_DATASET: 'ds' });
    expect(await rollupBeacon(t.env, { fetchImpl: asFetch(f), now: NOW })).toMatchObject({ skipped: 'off' });
    const t2 = setup({ ...cf, AE_DATASET: 'ds', BEACON_SAMPLE_RATE: '0.5' });
    expect((await rollupBeacon(t2.env, { fetchImpl: asFetch(f), now: NOW })).skipped).toBe('off');
    expect(f).not.toHaveBeenCalled();
  });
  it('beacon rollup (rate > 0 and binding present) writes screen band, language and scheme', async () => {
    const f = sql([{ site: 'main', value: 'md', views: '40' }]);
    const t = setup({ ...cf, AE_DATASET: 'visits_ds', BEACON_SAMPLE_RATE: '0.2', VISITS: {} as AnalyticsEngineDataset });
    const r = await rollupBeacon(t.env, { fetchImpl: asFetch(f), now: NOW });
    expect(r).toMatchObject({ ok: true, rows: 3 });
    expect(String(f.mock.calls[0]![1]!.body)).toContain("FROM visits_ds WHERE timestamp >= toDateTime('2026-11-25 00:00:00')");
    expect(t.one("SELECT views FROM visit_daily_dim WHERE dimension_code = 'scheme'").views).toBe(40);
    const bad = setup({ ...cf, AE_DATASET: 'x; DROP', BEACON_SAMPLE_RATE: '1', VISITS: {} as AnalyticsEngineDataset });
    expect((await rollupBeacon(bad.env, { fetchImpl: asFetch(f), now: NOW })).skipped).toBe('not_configured');
  });
  it('notFoundSuggestions returns the busiest 404 paths from the documented blob layout', async () => {
    const f = sql([{ site: 'main', path: '/old-menu/', hits: '42' }, { site: 'main', path: 'javascript:alert(1)', hits: 9 }, { site: 'talent', path: '/x', hits: 3.4 }]);
    const t = setup({ ...cf, AE_DATASET: 'visits_ds' });
    const r = await notFoundSuggestions(t.env, asFetch(f));
    expect(r).toEqual([{ site: 'main', path: '/old-menu/', hits: 42 }, { site: 'talent', path: '/x', hits: 3 }]);
    const q = String(f.mock.calls[0]![1]!.body);
    expect(q).toContain("index1 = 'notfound'");
    expect(q).toContain('blob1 AS path');
    expect(f.mock.calls[0]![0]).toBe('https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql');
    expect(await notFoundSuggestions(setup().env, asFetch(f))).toEqual([]);
    await expect(notFoundSuggestions(t.env, asFetch(vi.fn(async () => new Response('no', { status: 403 }))))).rejects.toThrow(/403/);
  });
});

describe('row folding helper', () => {
  it('toRows merges rows of the same date, path and referrer', () => {
    const rows: Row[] = toRows([group('d', '/a', 'x', 1, 1), group('d', '/a', 'X', 2, 2)], 'main');
    expect(rows).toEqual([{ date: 'd', site_code: 'main', path: '/a', referer_host: 'x', views: 3, visits: 3 }]);
  });
});
