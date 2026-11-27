import { describe, expect, it } from 'vitest';
import { runScheduled } from '../../src/modules/content/publish.ts';
import { CLAUDE, setup } from './harness.ts';

const tagsOf = (t: Awaited<ReturnType<typeof setup>>) => t.q<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key').map((r) => JSON.parse(r.cache_tags_json) as string[]);

describe('publish', () => {
  it('one batch: live columns, revision, search row, where-used rows, purge job, audit', async () => {
    const t = await setup();
    const media = t.addMedia();
    const snip = (await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA', blocks: [{ type: 'divider' }] })).body.snippet;
    const it = await t.create('entry', 'Launch day', {
      data: { summary: 'We launch', blocks: [{ type: 'rich_text', html: '<p>Zebracorn news</p>' }, { type: 'image', media_uuid: media }, { type: 'snippet', snippet_uuid: snip.uuid }] },
    });
    const r = await t.publish(it);
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ status: 'published', has_pending_draft: false, assistant_touched: false });
    expect(r.body.item.published_at).toBe('2026-11-26T12:00:00.000Z' as string | null);
    expect(t.one("SELECT action_code FROM content_item_log WHERE content_item_key = 1 ORDER BY content_item_log_key DESC LIMIT 1")).toEqual({ action_code: 'publish' });
    expect(t.q("SELECT title, body, site_code, locale_code FROM search_index WHERE search_index MATCH 'zebracorn'")).toEqual([{ title: 'Launch day', body: 'Zebracorn news', site_code: 'main', locale_code: 'en' }]);
    expect(t.count('media_usage')).toBe(1);
    expect(t.count('snippet_usage')).toBe(1);
    const tags = tagsOf(t).at(-1)!;
    expect(tags).toEqual(expect.arrayContaining([`item:${it.uuid}`, 'kind:entry', 'collection:blog', 'site:main', 'locale:en']));
    expect(t.count('audit_log', "action_code = 'content.publish'")).toBe(1);
  });

  it('a stale version writes nothing: no status change, no search row, no purge job, no audit', async () => {
    const t = await setup();
    const it = await t.create('page', 'Stale');
    const before = t.count('purge_job');
    const r = await t.call('POST', `/api/content/${it.uuid}/publish`, { row_version: 7 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('stale_row_version');
    expect(t.one('SELECT status_code FROM content_item')).toEqual({ status_code: 'draft' });
    expect(t.count('search_index')).toBe(0);
    expect(t.count('purge_job')).toBe(before);
    expect(t.count('audit_log', "action_code = 'content.publish'")).toBe(0);
  });

  it('a version that goes stale between the read and the batch rolls the whole batch back', async () => {
    const t = await setup();
    const it = await t.create('page', 'Race');
    const { publishItem } = await import('../../src/modules/content/publish.ts');
    const { loadItem } = await import('../../src/modules/content/model.ts');
    const row = (await loadItem(t.env.DB, it.uuid))!;
    // someone saves after we read the row
    t.sql.prepare('UPDATE content_item SET summary = ?, row_version = 1 WHERE content_item_uuid = ?').run('sneaky', it.uuid);
    const c = { req: new Request('https://x.invalid/'), url: new URL('https://x.invalid/'), env: t.env, db: t.env.DB, actor: 'jerry@example.test', now: () => t.clock.now, deps: {} };
    const res = await publishItem(c, row, 1, false);
    expect(res?.status).toBe(409);
    expect(t.one('SELECT status_code FROM content_item')).toEqual({ status_code: 'draft' });
    expect(t.count('purge_job')).toBe(0);
    expect(t.count('search_index')).toBe(0);
  });

  it('refuses an item that is not ready (required field) and one with nothing to publish', async () => {
    const t = await setup();
    const ev = await t.create('entry', 'Gig', { collection: 'presentations' });
    const bad = await t.call('PATCH', `/api/content/${ev.uuid}`, { row_version: 1, data: { title: '' } });
    const r = await t.publish(bad.body.item);
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ error: 'not_ready' });
    expect(r.body.checks).toContainEqual({ code: 'title_missing', level: 'error', field: 'title' });
    const ok = await t.call('PATCH', `/api/content/${ev.uuid}`, { row_version: 2, data: { title: 'Gig', fields: { event_date: '2026-12-01' } } });
    expect((await t.publish(ok.body.item)).status).toBe(200);
    const live = await t.get(ev.uuid);
    expect((await t.publish(live)).body.error).toBe('nothing_to_publish');
    const empty = await t.create('page', 'x');
    await t.call('PATCH', `/api/content/${empty.uuid}`, { row_version: 1, data: { title: '' } });
    expect((await t.publish({ uuid: empty.uuid, row_version: 2 })).body.checks).toContainEqual({ code: 'title_missing', level: 'error', field: 'title' });
  });

  it('requires the diff to be acknowledged for Claude-touched drafts, and only a human may publish', async () => {
    const t = await setup();
    const it = await t.create('page', 'Drafted by Claude', {}, CLAUDE);
    expect(it.assistant_touched).toBe(true);
    expect((await t.call('POST', `/api/content/${it.uuid}/publish`, { row_version: 1 }, CLAUDE)).status).toBe(403);
    const no = await t.publish(it);
    expect(no.status).toBe(409);
    expect(no.body.error).toBe('diff_required');
    expect((await t.publish(it, { acknowledged_diff: false })).body.error).toBe('diff_required');
    expect(t.one('SELECT status_code FROM content_item')).toEqual({ status_code: 'draft' });
    const yes = await t.publish(it, { acknowledged_diff: true });
    expect(yes.status).toBe(200);
    expect(yes.body.item.assistant_touched).toBe(false);
  });

  it('Claude editing a live page makes it need the diff again; the diff endpoint shows the change', async () => {
    const t = await setup();
    const it = await t.create('page', 'Live', { data: { summary: 'old' } });
    await t.publish(it);
    const live = await t.get(it.uuid);
    const edit = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: live.row_version, data: { summary: 'new words', title: 'Live!' } }, CLAUDE);
    expect(edit.body.item).toMatchObject({ assistant_touched: true, has_pending_draft: true });
    const diff = await t.call('GET', `/api/content/${it.uuid}/diff`);
    expect(diff.body.assistant_touched).toBe(true);
    expect(diff.body.changes.map((c: { field: string }) => c.field).sort()).toEqual(['summary', 'title']);
    expect((await t.publish(edit.body.item)).body.error).toBe('diff_required');
    expect((await t.publish(edit.body.item, { acknowledged_diff: true })).status).toBe(200);
  });

  it('a path change made through publish inserts a 301 and clears the whole site cache for the item', async () => {
    const t = await setup();
    const a = await t.create('page', 'Old name');
    const kid = await t.create('page', 'Kid', { parent_uuid: a.uuid });
    await t.publish(a);
    await t.publish(kid);
    const cur = await t.get(a.uuid);
    const edit = await t.call('PATCH', `/api/content/${a.uuid}`, { row_version: cur.row_version, data: { slug: 'new-name' } });
    expect(edit.body.item.path).toBe('/old-name/'); // live path unchanged until Publish
    const r = await t.publish(edit.body.item);
    expect(r.body.item.path).toBe('/new-name/');
    expect((await t.get(kid.uuid)).path).toBe('/new-name/kid/');
    const redirects = t.q<{ from_path: string; to_path_or_url: string; http_status: number }>("SELECT from_path, to_path_or_url, http_status FROM site_redirect WHERE source_code = 'auto' AND deleted_at_utc IS NULL ORDER BY from_path");
    expect(redirects).toEqual([
      { from_path: '/old-name/', to_path_or_url: '/new-name/', http_status: 301 },
      { from_path: '/old-name/kid/', to_path_or_url: '/new-name/kid/', http_status: 301 },
    ]);
    expect(tagsOf(t).at(-1)).toContain('site:main');
  });

  it('a path already taken blocks the publish with nothing written', async () => {
    const t = await setup();
    const a = await t.create('page', 'Mine');
    await t.publish(a);
    const live = await t.get(a.uuid);
    const edit = await t.call('PATCH', `/api/content/${a.uuid}`, { row_version: live.row_version, data: { slug: 'wanted' } });
    await t.create('page', 'Wanted');
    const jobs = t.count('purge_job');
    const r = await t.publish(edit.body.item);
    expect(r.body.error).toBe('path_taken');
    expect(t.count('purge_job')).toBe(jobs);
  });

  it('noindex items are published but never enter the search index', async () => {
    const t = await setup();
    const it = await t.create('page', 'Secret', { data: { is_noindex: true } });
    await t.publish(it);
    expect(t.count('search_index')).toBe(0);
  });
});

describe('unpublish', () => {
  it('goes offline: status, search row, purge, audit; refuses what is not published', async () => {
    const t = await setup();
    const it = await t.create('page', 'Soon gone');
    expect((await t.call('POST', `/api/content/${it.uuid}/unpublish`, { row_version: 1 })).body.error).toBe('not_published');
    await t.publish(it);
    const live = await t.get(it.uuid);
    expect(t.count('search_index')).toBe(1);
    const r = await t.call('POST', `/api/content/${it.uuid}/unpublish`, { row_version: live.row_version });
    expect(r.body.item.status).toBe('unpublished');
    expect(t.count('search_index')).toBe(0);
    expect(tagsOf(t).at(-1)).toContain(`item:${it.uuid}`);
    expect(t.one("SELECT action_code FROM content_item_log ORDER BY content_item_log_key DESC LIMIT 1")).toEqual({ action_code: 'unpublish' });
    expect((await t.call('POST', `/api/content/${it.uuid}/unpublish`, { row_version: 1 }, CLAUDE)).status).toBe(403);
    // it can be published again
    expect((await t.publish(await t.get(it.uuid))).status).toBe(200);
  });
});

describe('schedule', () => {
  it('sets and clears publish_at and unpublish_at, refusing the past and a backwards window', async () => {
    const t = await setup();
    const it = await t.create('page', 'Timed');
    const past = await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-26T11:00:00Z' });
    expect(past.body.error).toBe('schedule_in_past');
    const back = await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-28T10:00:00Z', unpublish_at: '2026-11-27T10:00:00Z' });
    expect(back.body.error).toBe('unpublish_before_publish');
    const ok = await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-27T10:00:00Z', unpublish_at: '2026-11-30T10:00:00Z' });
    expect(ok.body.item).toMatchObject({ publish_at: '2026-11-27T10:00:00.000Z', unpublish_at: '2026-11-30T10:00:00.000Z' });
    const clear = await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: ok.body.item.row_version, publish_at: null });
    expect(clear.body.item.publish_at).toBeNull();
    expect((await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2027-01-01T00:00:00Z' })).body.error).toBe('stale_row_version');
  });

  it('scheduling a Claude draft needs the diff acknowledged', async () => {
    const t = await setup();
    const it = await t.create('page', 'By Claude', {}, CLAUDE);
    const r = await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-27T10:00:00Z' });
    expect(r.body.error).toBe('diff_required');
    expect((await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-27T10:00:00Z', acknowledged_diff: true })).status).toBe(200);
  });

  it('runScheduled publishes and unpublishes what is due, and leaves the rest', async () => {
    const t = await setup();
    const soon = await t.create('page', 'Soon');
    const later = await t.create('page', 'Later');
    const live = await t.create('page', 'Ends');
    await t.publish(live);
    const endsLive = await t.get(live.uuid);
    await t.call('POST', `/api/content/${soon.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-26T13:00:00Z' });
    await t.call('POST', `/api/content/${later.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-27T13:00:00Z' });
    await t.call('POST', `/api/content/${live.uuid}/schedule`, { row_version: endsLive.row_version, unpublish_at: '2026-11-26T14:00:00Z' });
    expect(await runScheduled(t.env, new Date('2026-11-26T12:30:00Z'))).toEqual({ published: [], unpublished: [], cleared: [], skipped: [] });
    const r = await runScheduled(t.env, new Date('2026-11-26T14:30:00Z'));
    expect(r.published).toEqual([soon.uuid]);
    expect(r.unpublished).toEqual([live.uuid]);
    expect((await t.get(soon.uuid)).status).toBe('published');
    expect((await t.get(live.uuid)).status).toBe('unpublished');
    expect((await t.get(later.uuid)).status).toBe('draft');
    expect(t.one("SELECT modified_by FROM content_item WHERE content_item_uuid = ?", soon.uuid)).toEqual({ modified_by: 'system:schedule' });
    expect((await runScheduled(t.env, new Date('2026-11-26T14:31:00Z'))).published).toEqual([]);
    expect(t.count('purge_job')).toBeGreaterThanOrEqual(3);
  });

  it('never publishes a Claude-touched draft unattended, and clears a window that already passed', async () => {
    const t = await setup();
    const it = await t.create('page', 'Needs eyes');
    await t.call('POST', `/api/content/${it.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-26T13:00:00Z' });
    // Claude edits afterwards
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 2, data: { summary: 'tampered' } }, CLAUDE);
    const r = await runScheduled(t.env, new Date('2026-11-26T14:00:00Z'));
    expect(r.skipped).toEqual([{ uuid: it.uuid, reason: 'diff_required' }]);
    expect((await t.get(it.uuid)).status).toBe('draft');

    const win = await t.create('page', 'Window');
    await t.call('POST', `/api/content/${win.uuid}/schedule`, { row_version: 1, publish_at: '2026-11-26T13:00:00Z', unpublish_at: '2026-11-26T13:30:00Z' });
    const r2 = await runScheduled(t.env, new Date('2026-11-26T15:00:00Z'));
    expect(r2.cleared).toEqual([win.uuid]);
    expect((await t.get(win.uuid)).status).toBe('draft');
  });

  it('reports an item that cannot publish and keeps the schedule for the next run', async () => {
    const t = await setup();
    const ev = await t.create('page', 'No title');
    await t.call('PATCH', `/api/content/${ev.uuid}`, { row_version: 1, data: { title: '' } });
    await t.call('POST', `/api/content/${ev.uuid}/schedule`, { row_version: 2, publish_at: '2026-11-26T13:00:00Z' });
    const r = await runScheduled(t.env, new Date('2026-11-26T14:00:00Z'));
    expect(r.skipped).toEqual([{ uuid: ev.uuid, reason: 'not_ready' }]);
    expect((await t.get(ev.uuid)).status).toBe('draft');
  });
});
