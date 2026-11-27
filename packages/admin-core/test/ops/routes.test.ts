import { describe, expect, it } from 'vitest';
import { ACTOR, NOW, jsonOf, rig, useFakes } from './setup.ts';
import { deps } from '../../src/modules/ops/util.ts';

const { fetchMock } = useFakes();
const U = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86400000).toISOString();

describe('auth and method guards (every route)', () => {
  const paths = ['/api/overview', '/api/sites', '/api/settings', '/api/audit', '/api/releases', '/api/data-health', '/api/budget', '/api/mcp-usage', '/api/jobs'];
  it('401 without an actor, 405 on DELETE, null for foreign paths', async () => {
    const r = await rig();
    for (const p of paths) {
      expect((await r.call(p, {}, null)).status, p).toBe(401);
      expect((await r.call(p, { method: 'DELETE' })).status, p).toBe(405);
    }
    expect((await r.call('/api/other')).status).toBe(404);
    expect((await r.call('/api/sitesx')).status).toBe(404);
  });
});

describe('sites', () => {
  it('lists catalog + locales + live probe + admin row; counts', async () => {
    const r = await rig();
    fetchMock.mockImplementation(async (url) => (String(url).includes('talent') ? new Response('{}', { status: 503 }) : new Response('{"version":"9"}', { status: 200 })));
    const main = r.sql.prepare("SELECT site_key FROM site_catalog WHERE site_code = 'main'").get() as { site_key: number };
    r.sql.prepare("INSERT INTO messages (message_uuid, site_key, status_code, created_at_utc) VALUES (?, ?, 'new', ?)").run(U(1), main.site_key, iso(1));
    r.sql.prepare("INSERT INTO analytics_daily (date, site_code, path, referer_host, views, visits) VALUES ('2026-11-25', 'main', '/', '', 10, 4)").run();
    const res = await r.call('/api/sites');
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    const by = Object.fromEntries(body.sites.map((s: { site_code: string }) => [s.site_code, s]));
    expect(Object.keys(by)).toEqual(['main', 'talent', 'admin']);
    expect(by.main.locales).toEqual(['en', 'es']);
    expect(by.main.health).toMatchObject({ ok: true, status: 200, version: '9' });
    expect(by.main).toMatchObject({ visits_7d: 4, new_messages: 1, messages_7d: 1, signups_7d: 0 });
    expect(by.talent.health).toMatchObject({ ok: false, status: 503 });
    expect(by.admin).toMatchObject({ synthetic: true, host: 'admin.example.test', health: { ok: true, version: '1.2.3' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a probe that never answers times out; a throwing probe is unreachable', async () => {
    const r = await rig();
    deps.timeoutMs = 20;
    fetchMock.mockImplementation((url) => (String(url).includes('main') ? new Promise<Response>(() => {}) : Promise.reject(new Error('boom'))));
    const body = await jsonOf(await r.call('/api/sites'));
    expect(body.sites[0].health).toMatchObject({ ok: false, error: 'timeout' });
    expect(body.sites[1].health).toMatchObject({ ok: false, error: 'unreachable' });
  });
});

describe('settings', () => {
  it('summarises version, actor, counts, setting codes but never values', async () => {
    const r = await rig();
    const main = r.sql.prepare("SELECT site_key FROM site_catalog WHERE site_code = 'main'").get() as { site_key: number };
    r.sql.prepare("INSERT INTO site_setting (site_key, setting_code, value_json) VALUES (?, 'head_code', '\"<script>secret</script>\"') ON CONFLICT (site_key, setting_code) DO UPDATE SET value_json = excluded.value_json").run(main.site_key);
    r.sql.prepare("INSERT INTO meta (meta_code, value_text) VALUES ('writes_today', '7'), ('budget_cache', 'x')").run();
    const res = await r.call('/api/settings');
    const text = await res.text();
    expect(text).not.toContain('secret');
    const body = JSON.parse(text);
    expect(body).toMatchObject({ ok: true, version: '1.2.3', actor: ACTOR, counts: { sites: 2, locales: 3, content_items: 0 } });
    expect(body.config.site_settings.filter((s: { setting_code: string }) => s.setting_code === 'head_code')).toHaveLength(1);
    expect(body.config.meta).toEqual({ writes_today: '7' });
  });
  it('empty database still answers', async () => {
    const r = await rig();
    expect((await r.call('/api/settings')).status).toBe(200);
  });
});

describe('audit', () => {
  it('pages newest first with filters', async () => {
    const r = await rig();
    for (let i = 1; i <= 5; i++) r.sql.prepare("INSERT INTO audit_log (actor, action_code, table_name, detail_json) VALUES (?, 'x.update', ?, '{\"i\":1}')").run(i % 2 ? 'a@example.test' : 'b@example.test', i < 4 ? 'tag' : 'page');
    const p1 = await jsonOf(await r.call('/api/audit?limit=2'));
    expect(p1.items.map((x: { audit_log_key: number }) => x.audit_log_key)).toEqual([5, 4]);
    expect(p1.items[0].detail).toEqual({ i: 1 });
    expect(p1.next_cursor).toBe('4');
    const p2 = await jsonOf(await r.call(`/api/audit?limit=2&cursor=${p1.next_cursor}`));
    expect(p2.items.map((x: { audit_log_key: number }) => x.audit_log_key)).toEqual([3, 2]);
    const f = await jsonOf(await r.call('/api/audit?table=tag&actor=a@example.test'));
    expect(f.items.map((x: { audit_log_key: number }) => x.audit_log_key)).toEqual([3, 1]);
    expect(f.next_cursor).toBeNull();
  });
  it('empty log', async () => {
    const r = await rig();
    expect(await jsonOf(await r.call('/api/audit'))).toMatchObject({ items: [], next_cursor: null });
  });
});

describe('releases', () => {
  it('POST records a release plus an audit row; GET lists it', async () => {
    const r = await rig();
    const post = await r.call('/api/releases', { method: 'POST', body: JSON.stringify({ version: '1.2.3', git_sha: 'abc1234', notes: 'first' }) });
    expect(post.status).toBe(201);
    expect((await jsonOf(post)).release).toMatchObject({ worker_code: 'admin', version_text: '1.2.3', git_sha: 'abc1234', deployed_by: ACTOR, notes: 'first' });
    const list = await jsonOf(await r.call('/api/releases'));
    expect(list.items).toHaveLength(1);
    expect((r.sql.prepare("SELECT action_code FROM audit_log").get() as { action_code: string }).action_code).toBe('release.record');
  });
  it('rejects bad sha, unknown keys, bad JSON; empty list is fine', async () => {
    const r = await rig();
    expect((await r.call('/api/releases', { method: 'POST', body: JSON.stringify({ version: '1', git_sha: 'XYZ' }) })).status).toBe(422);
    expect((await r.call('/api/releases', { method: 'POST', body: JSON.stringify({ version: '1', git_sha: 'abc1234', extra: 1 }) })).status).toBe(422);
    expect((await r.call('/api/releases', { method: 'POST', body: '{' })).status).toBe(400);
    expect(await jsonOf(await r.call('/api/releases'))).toMatchObject({ items: [], next_cursor: null });
  });
});

describe('data-health', () => {
  it('counts tables from sqlite_master, trend, failures, analytics gaps', async () => {
    const r = await rig();
    r.sql.prepare("INSERT INTO table_count_snapshot VALUES ('2026-11-25', 'site_catalog', 1)").run();
    r.sql.prepare("INSERT INTO job_run (job_code, status_code, started_at_utc) VALUES ('j', 'error', ?)").run(iso(1));
    r.sql.prepare("INSERT INTO job_run (job_code, status_code, started_at_utc) VALUES ('old', 'error', ?)").run(iso(20));
    for (const d of ['2026-11-20', '2026-11-21', '2026-11-24']) r.sql.prepare("INSERT INTO analytics_daily VALUES (?, 'main', '/', '', 1, 1)").run(d);
    const body = await jsonOf(await r.call('/api/data-health'));
    const names = body.tables.map((t: { table: string }) => t.table);
    expect(names).toContain('site_catalog');
    expect(names.some((n: string) => n.startsWith('sqlite_'))).toBe(false);
    expect(body.tables.find((t: { table: string }) => t.table === 'site_catalog')).toMatchObject({ row_count: 2, delta: 1 });
    expect(body.job_failures_7d).toHaveLength(1);
    expect(body.analytics_gaps).toEqual(['2026-11-22', '2026-11-23', '2026-11-25']);
  });
  it('skips FTS shadow tables', async () => {
    const r = await rig();
    r.sql.prepare('CREATE VIRTUAL TABLE zz_fts USING fts5(a)').run();
    const names = (await jsonOf(await r.call('/api/data-health'))).tables.map((t: { table: string }) => t.table);
    expect(names).toContain('zz_fts');
    expect(names.filter((n: string) => n.startsWith('zz_fts_'))).toEqual([]);
  });
  it('empty analytics: no gaps', async () => {
    const r = await rig();
    expect((await jsonOf(await r.call('/api/data-health'))).analytics_gaps).toEqual([]);
  });
});

describe('mcp-usage', () => {
  it('per tool counts, errors, percentiles, 7 vs 30 days', async () => {
    const r = await rig();
    const ins = r.sql.prepare('INSERT INTO mcp_tool_call (tool_code, actor, status_code, duration_ms, at_utc) VALUES (?, ?, ?, ?, ?)');
    for (const ms of [10, 20, 30, 40, 100]) ins.run('list_pages', 'svc', 'ok', ms, iso(1));
    ins.run('list_pages', 'svc', 'error', 500, iso(2));
    ins.run('list_pages', 'svc', 'ok', 5, iso(15));
    ins.run('get_page', 'svc', 'denied', 1, iso(3));
    ins.run('ancient', 'svc', 'ok', 1, iso(60));
    const body = await jsonOf(await r.call('/api/mcp-usage'));
    expect(body.tools.map((t: { tool: string }) => t.tool)).toEqual(['get_page', 'list_pages']);
    const lp = body.tools.find((t: { tool: string }) => t.tool === 'list_pages');
    expect(lp.last_7d).toEqual({ calls: 6, errors: 1, p50_ms: 30, p95_ms: 500 });
    expect(lp.last_30d.calls).toBe(7);
    expect(body.totals.last_30d.calls).toBe(8);
  });
  it('empty table', async () => {
    const r = await rig();
    expect(await jsonOf(await r.call('/api/mcp-usage'))).toMatchObject({ tools: [], totals: { last_7d: { calls: 0, p50_ms: null } } });
  });
});

describe('overview', () => {
  it('works on an empty database', async () => {
    const r = await rig();
    const res = await r.call('/api/overview');
    expect(res.status).toBe(200);
    const b = await jsonOf(res);
    expect(b.needs_attention).toMatchObject({ new_messages: 0, failed_purge_jobs: 0, health_failures: 0, contact_match_pending: 0, drafts_awaiting_review: 0 });
    expect(b.pipeline).toEqual({});
    expect(b.budget).toMatchObject({ configured: false, warn: false });
  });
  it('aggregates attention, pipeline, drafts and publishes', async () => {
    const r = await rig();
    fetchMock.mockImplementation(async (url) => (String(url).includes('talent') ? new Response('{}', { status: 500 }) : new Response('{}', { status: 200 })));
    const main = r.sql.prepare("SELECT site_key FROM site_catalog WHERE site_code = 'main'").get() as { site_key: number };
    r.sql.prepare("INSERT INTO messages (message_uuid, site_key, status_code, created_at_utc) VALUES (?, ?, 'new', ?), (?, ?, 'read', ?)").run(U(1), main.site_key, iso(1), U(2), main.site_key, iso(2));
    r.sql.prepare("INSERT INTO purge_job (purge_job_uuid, cache_tags_json, status_code) VALUES (?, '[\"a\"]', 'failed'), (?, '[\"b\"]', 'pending')").run(U(3), U(4));
    r.sql.prepare("INSERT INTO board_cards (board_card_uuid, title, stage_code) VALUES (?, 'x', 'ready_for_review'), (?, 'y', 'idea')").run(U(5), U(6));
    r.sql.prepare("INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, slug, path, title, status_code, assistant_touched) VALUES (?, ?, 'en', ?, 'page', 'a', '/a/', 'Draft A', 'draft', 1)").run(U(7), main.site_key, U(7));
    r.sql.prepare("INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, slug, path, title, status_code, published_at_utc) VALUES (?, ?, 'en', ?, 'page', 'b', '/b/', 'Pub B', 'published', ?)").run(U(8), main.site_key, U(8), iso(1));
    const b = await jsonOf(await r.call('/api/overview'));
    expect(b.needs_attention).toMatchObject({ new_messages: 1, failed_purge_jobs: 1, health_failures: 1, drafts_awaiting_review: 2 });
    expect(b.needs_attention.detail.failing_sites).toEqual(['talent']);
    expect(b.inbox_7d.total).toBe(2);
    expect(b.pipeline).toEqual({ ready_for_review: 1, idea: 1 });
    expect(b.drafts[0]).toMatchObject({ title: 'Draft A', assistant_touched: true });
    expect(b.recent_publishes[0].title).toBe('Pub B');
    expect(b.sites).toMatchObject({ total: 3, healthy: 2 });
    expect(b.budget.purge).toEqual({ pending: 1, failed: 1 });
  });
});
