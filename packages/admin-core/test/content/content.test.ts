import { describe, expect, it } from 'vitest';
import { MAX_BULK } from '../../src/modules/content/items.ts';
import { body, CLAUDE, setup } from './harness.ts';

describe('create and read', () => {
  it('creates a draft with a path, links, and a revision', async () => {
    const t = await setup();
    const r = await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'page', title: 'About us', data: { blocks: body('Hi'), summary: 'S' } });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ kind: 'page', status: 'draft', path: '/about-us/', row_version: 1, assistant_touched: false });
    expect(r.body.item.data).toMatchObject({ title: 'About us', slug: 'about-us', summary: 'S' });
    expect(t.count('content_item_log', "action_code = 'insert'")).toBe(1);
    expect(t.count('audit_log', "action_code = 'content.create'")).toBe(1);
    expect((await t.call('GET', `/api/content/${r.body.item.uuid}`)).body.item.title).toBeUndefined();
    expect((await t.call('GET', `/api/content/${r.body.item.uuid}`)).status).toBe(200);
    expect((await t.call('GET', '/api/content/01900000-0000-7000-8000-000000000000')).status).toBe(404);
  });

  it('validates kind, locale, fields, blocks and sanitizes rich text', async () => {
    const t = await setup();
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'nope', title: 'x' })).body.error).toBe('unknown_kind');
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'fr', kind: 'page', title: 'x' })).body.error).toBe('unknown_locale');
    expect((await t.call('POST', '/api/content', { site: 'nope', locale: 'en', kind: 'page', title: 'x' })).status).toBe(404);
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'page', title: 'x', extra: 1 })).status).toBe(422);
    const unknown = await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'page', title: 'x', data: { fields: { bogus: 1 } } });
    expect(unknown.status).toBe(422);
    expect(unknown.body.issues[0]).toMatchObject({ path: 'fields.', message: 'unknown_field' });
    const badEmbed = await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'page', title: 'x', data: { blocks: [{ type: 'embed', provider: 'youtube', url: 'https://evil.example/x' }] } });
    expect(badEmbed.status).toBe(422);
    const it = await t.create('page', 'Clean', { data: { blocks: [{ type: 'rich_text', html: '<p onclick="x()">ok</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>' }] } });
    expect(it.data.blocks[0].html).toBe('<p>ok</p>bad');
    expect(JSON.stringify(it)).not.toContain('<script');
  });

  it('unknown media, snippet, tag and author references are refused', async () => {
    const t = await setup();
    const ghost = '01900000-0000-7000-8000-0000000000aa';
    const r = await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'page', title: 'x', data: { blocks: [{ type: 'image', media_uuid: ghost }, { type: 'snippet', snippet_uuid: ghost }], tag_uuids: [ghost], author_uuids: [ghost] } });
    expect(r.status).toBe(422);
    expect(r.body.issues.map((i: { message: string }) => i.message).sort()).toEqual(['unknown_author', 'unknown_media', 'unknown_snippet', 'unknown_tag']);
  });

  it('children get parent paths; kind and parent rules hold; slugs are unique', async () => {
    const t = await setup();
    const home = await t.create('home', 'Home');
    expect(home.path).toBe('/');
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', kind: 'home', title: 'Again' })).body.error).toBe('home_exists');
    const parent = await t.create('page', 'Services');
    const child = await t.create('page', 'Design', { parent_uuid: parent.uuid });
    expect(child.path).toBe('/services/design/');
    expect(child.parent_uuid).toBe(parent.uuid);
    const post = await t.call('POST', '/api/content', { site: 'main', locale: 'en', collection: 'blog', title: 'P', parent_uuid: parent.uuid });
    expect(post.body.error).toBe('parent_kind_not_allowed');
    const p = await t.create('entry', 'Hello world');
    expect(p.path).toBe('/blog/hello-world/');
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', collection: 'blog', title: 'x', slug: 'hello-world' })).body.error).toBe('path_taken');
    expect((await t.create('entry', 'Hello world')).path).toBe('/blog/hello-world-2/');
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', collection: 'blog', title: 'x', slug: 'Bad Slug!' })).status).toBe(422);
    const es = await t.call('POST', '/api/content', { site: 'main', locale: 'es', kind: 'home', title: 'Inicio' });
    expect(es.body.item.path).toBe('/es/');
  });
});

describe('list', () => {
  it('filters by kind, status, text and pages with a cursor', async () => {
    const t = await setup();
    for (const n of ['Alpha', 'Beta', 'Gamma']) await t.create('page', n);
    const post = await t.create('entry', 'Alpha post');
    await t.publish(post);
    expect((await t.call('GET', '/api/content?site=main&locale=en&kind=entry')).body.items).toHaveLength(1);
    expect((await t.call('GET', '/api/content?status=published')).body.items.map((i: { title: string }) => i.title)).toEqual(['Alpha post']);
    expect((await t.call('GET', '/api/content?q=alpha')).body.items).toHaveLength(2);
    expect((await t.call('GET', '/api/content?q=100%25_')).body.items).toHaveLength(0);
    const p1 = await t.call('GET', '/api/content?limit=3');
    expect(p1.body.items).toHaveLength(3);
    const p2 = await t.call('GET', `/api/content?limit=3&cursor=${p1.body.next_cursor}`);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.next_cursor).toBeNull();
    expect((await t.call('GET', '/api/content?kind=zzz')).status).toBe(422);
    expect((await t.call('GET', '/api/content?assistant=1')).body.items).toHaveLength(0);
  });

  it('filters by tag and author', async () => {
    const t = await setup();
    const a = await t.create('entry', 'Tagged');
    await t.create('entry', 'Plain');
    const tag = (await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: 'News', slug: 'news' })).body.tag as { uuid: string };
    const author = (await t.call('POST', '/api/authors', { site: 'main', display_name: 'Ada' })).body.author as { uuid: string };
    expect((await t.call('PATCH', `/api/content/${a.uuid}`, { row_version: a.row_version, data: { tag_uuids: [tag.uuid], author_uuids: [author.uuid] } })).status).toBe(200);
    expect((await t.call('GET', `/api/content?tag=${tag.uuid}`)).body.items.map((i: { title: string }) => i.title)).toEqual(['Tagged']);
    expect((await t.call('GET', `/api/content?author=${author.uuid}`)).body.items.map((i: { title: string }) => i.title)).toEqual(['Tagged']);
    expect((await t.call('GET', '/api/content?tag=nope')).status).toBe(422);
  });
});

describe('update (autosave)', () => {
  it('an unchanged payload writes nothing; a change bumps the version; stale is 409', async () => {
    const t = await setup();
    const it = await t.create('page', 'Doc');
    const same = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { title: 'Doc', summary: '' } });
    expect(same.body).toMatchObject({ ok: true, changed: false, row_version: 1 });
    expect(t.count('content_item_log')).toBe(1);
    expect(t.count('audit_log', "action_code = 'content.update'")).toBe(0);
    const diff = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { summary: 'New' } });
    expect(diff.body.changed).toBe(true);
    expect(diff.body.item).toMatchObject({ row_version: 2 });
    expect(t.count('content_item_log')).toBe(2);
    const stale = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { summary: 'Other' } });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('stale_row_version');
    expect((await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 2, data: { fields: { nope: 1 } } })).status).toBe(422);
    expect((await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 2, data: { zzz: 1 } })).status).toBe(422);
  });

  it('a slug change on a draft re-paths the item and its children; a taken path is refused', async () => {
    const t = await setup();
    const a = await t.create('page', 'Alpha');
    const kid = await t.create('page', 'Kid', { parent_uuid: a.uuid });
    await t.create('page', 'Beta');
    expect((await t.call('PATCH', `/api/content/${a.uuid}`, { row_version: 1, data: { slug: 'beta' } })).body.error).toBe('path_taken');
    const r = await t.call('PATCH', `/api/content/${a.uuid}`, { row_version: 1, data: { slug: 'omega' } });
    expect(r.body.item.path).toBe('/omega/');
    expect((await t.get(kid.uuid)).path).toBe('/omega/kid/');
  });

  it('a published item keeps edits in draft_json; editing back to live clears the draft', async () => {
    const t = await setup();
    const it = await t.create('page', 'Live page', { data: { summary: 'one' } });
    expect((await t.publish(it)).status).toBe(200);
    const cur = await t.get(it.uuid);
    const r = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: cur.row_version, data: { summary: 'two' } });
    expect(r.body.item).toMatchObject({ has_pending_draft: true, status: 'published' });
    expect(r.body.item.data.summary).toBe('two');
    expect(r.body.item.live.summary).toBe('one');
    const back = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: r.body.item.row_version, data: { summary: 'one' } });
    expect(back.body.item.has_pending_draft).toBe(false);
  });

  it('Claude edits set assistant_touched', async () => {
    const t = await setup();
    const it = await t.create('page', 'By Claude', {}, CLAUDE);
    expect(it.assistant_touched).toBe(true);
    expect((await t.call('GET', '/api/content?assistant=1')).body.items).toHaveLength(1);
  });
});

describe('tree, move, copy', () => {
  it('builds the tree; move re-parents with paths, refuses cycles, and reorders', async () => {
    const t = await setup();
    const a = await t.create('page', 'A');
    const b = await t.create('page', 'B');
    const c = await t.create('page', 'C', { parent_uuid: a.uuid });
    const tree = (await t.call('GET', '/api/content/tree?site=main&locale=en')).body.tree;
    expect(tree.map((n: { title: string }) => n.title)).toEqual(['A', 'B']);
    expect(tree[0].children[0].title).toBe('C');
    expect(tree[0].row_version).toBeGreaterThanOrEqual(1);

    const moved = await t.call('POST', `/api/content/${c.uuid}/move`, { row_version: 1, parent_uuid: b.uuid });
    expect(moved.body.item.path).toBe('/b/c/');
    const cycle = await t.call('POST', `/api/content/${b.uuid}/move`, { row_version: 1, parent_uuid: c.uuid });
    expect(cycle.status).toBe(409);
    expect(cycle.body.error).toBe('parent_cycle');
    expect((await t.call('POST', `/api/content/${b.uuid}/move`, { row_version: 9, parent_uuid: null })).status).toBe(409);

    // reorder: B before A
    const ro = await t.call('POST', `/api/content/${b.uuid}/move`, { row_version: 1, before_uuid: a.uuid });
    expect(ro.body.changed).toBe(true);
    const tree2 = (await t.call('GET', '/api/content/tree?site=main&locale=en')).body.tree;
    expect(tree2.map((n: { title: string }) => n.title)).toEqual(['B', 'A']);
    expect((await t.call('POST', `/api/content/${a.uuid}/move`, { row_version: 1, parent_uuid: a.uuid })).status).toBe(409);
  });

  it('moving a published page makes a 301 and a purge job', async () => {
    const t = await setup();
    const a = await t.create('page', 'Parent');
    const b = await t.create('page', 'Mover');
    await t.publish(b);
    const cur = await t.get(b.uuid);
    const r = await t.call('POST', `/api/content/${b.uuid}/move`, { row_version: cur.row_version, parent_uuid: a.uuid });
    expect(r.body.item.path).toBe('/parent/mover/');
    expect(t.one("SELECT from_path, to_path_or_url AS to_path FROM site_redirect WHERE source_code = 'auto'")).toMatchObject({ from_path: '/mover/', to_path: '/parent/mover/' });
    const jobs = t.q<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key DESC');
    expect(JSON.parse(jobs[0]!.cache_tags_json)).toContain('site:main');
  });

  it('copy makes drafts, optionally with children, and keeps nothing live', async () => {
    const t = await setup();
    const a = await t.create('page', 'Original', { data: { blocks: body('x') } });
    await t.create('page', 'Child', { parent_uuid: a.uuid });
    await t.publish(a);
    const one = await t.call('POST', `/api/content/${a.uuid}/copy`, {});
    expect(one.status).toBe(201);
    expect(one.body.items).toHaveLength(1);
    expect(one.body.items[0]).toMatchObject({ title: 'Original (copy)', path: '/original-copy/' });
    const full = await t.call('POST', `/api/content/${a.uuid}/copy`, { with_children: true, title: 'Dup' });
    expect(full.body.items.map((i: { path: string }) => i.path)).toEqual(['/original-copy-2/', '/original-copy-2/child/']);
    const copy = await t.get(full.body.items[0].uuid);
    expect(copy).toMatchObject({ status: 'draft', published_at: null });
    expect(copy.translation_uuid).toBe(copy.uuid);
    const home = await t.create('home', 'Home');
    expect((await t.call('POST', `/api/content/${home.uuid}/copy`, {})).body.error).toBe('home_not_copyable');
  });
});

describe('bulk actions', () => {
  async function tag(t: Awaited<ReturnType<typeof setup>>, slug: string) {
    return (await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: slug, slug })).body.tag as { uuid: string };
  }
  it('tags and untags several items (published ones stay pending)', async () => {
    const t = await setup();
    const a = await t.create('entry', 'One');
    const b = await t.create('entry', 'Two');
    await t.publish(b);
    const news = await tag(t, 'news');
    const r = await t.call('POST', '/api/content/bulk', { action: 'tag', uuids: [a.uuid, b.uuid], tag_uuid: news.uuid });
    expect(r.body).toMatchObject({ ok: true, updated: 2 });
    expect((await t.get(a.uuid)).data.tag_uuids).toEqual([news.uuid]);
    const two = await t.get(b.uuid);
    expect(two.has_pending_draft).toBe(true);
    expect(two.live.tag_uuids).toEqual([]);
    expect((await t.call('POST', '/api/content/bulk', { action: 'tag', uuids: [a.uuid], tag_uuid: news.uuid })).body).toMatchObject({ updated: 0, skipped: [a.uuid] });
    expect((await t.call('POST', '/api/content/bulk', { action: 'untag', uuids: [a.uuid], tag_uuid: news.uuid })).body.updated).toBe(1);
  });

  it('trashes in one call, children first, refusing a parent whose children stay', async () => {
    const t = await setup();
    const p = await t.create('page', 'P');
    const k = await t.create('page', 'K', { parent_uuid: p.uuid });
    const refused = await t.call('POST', '/api/content/bulk', { action: 'trash', items: [{ uuid: p.uuid, row_version: 1 }] });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('has_children');
    const stale = await t.call('POST', '/api/content/bulk', { action: 'trash', items: [{ uuid: p.uuid, row_version: 5 }, { uuid: k.uuid, row_version: 1 }] });
    expect(stale.body.error).toBe('stale_row_version');
    const ok = await t.call('POST', '/api/content/bulk', { action: 'trash', items: [{ uuid: p.uuid, row_version: 1 }, { uuid: k.uuid, row_version: 1 }] });
    expect(ok.body).toMatchObject({ ok: true, trashed: 2 });
    expect(t.count('content_item', 'deleted_at_utc IS NOT NULL')).toBe(2);
    expect((await t.call('POST', '/api/content/bulk', { action: 'trash', items: [{ uuid: p.uuid, row_version: 1 }] }, CLAUDE)).status).toBe(409);
  });

  it('changes the board stage of linked cards and reports the rest as skipped', async () => {
    const t = await setup();
    const a = await t.create('entry', 'Linked');
    const b = await t.create('entry', 'Unlinked');
    const card = (await t.call('POST', '/api/board/cards', { title: 'Card', content_uuid: a.uuid })).body.card;
    const r = await t.call('POST', '/api/content/bulk', { action: 'stage', uuids: [a.uuid, b.uuid], stage_code: 'ready_for_review' });
    expect(r.body).toMatchObject({ moved: 1, skipped: [b.uuid] });
    expect((await t.call('GET', `/api/board/cards/${card.uuid}`)).body.card.stage).toBe('ready_for_review');
  });

  it('caps the call size and refuses duplicates', async () => {
    const t = await setup();
    const many = Array.from({ length: MAX_BULK + 1 }, (_, i) => `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`);
    expect((await t.call('POST', '/api/content/bulk', { action: 'stage', uuids: many, stage_code: 'idea' })).status).toBe(422);
    const a = await t.create('page', 'A');
    expect((await t.call('POST', '/api/content/bulk', { action: 'stage', uuids: [a.uuid, a.uuid], stage_code: 'idea' })).body.error).toBe('invalid_uuids');
    expect((await t.call('POST', '/api/content/bulk', { action: 'stage', uuids: ['01900000-0000-7000-8000-000000000999'], stage_code: 'idea' })).status).toBe(404);
  });
});
