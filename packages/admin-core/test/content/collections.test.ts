import { describe, expect, it } from 'vitest';
import { body, setup } from './harness.ts';

describe('collections', () => {
  it('GET /api/collections lists the config collections (read-only: no writes here)', async () => {
    const t = await setup();
    const r = await t.call('GET', '/api/collections');
    expect(r.body.collections.map((c: { code: string; site: string }) => `${c.site}/${c.code}`)).toEqual([
      'main/blog', 'main/portfolio', 'main/publications', 'main/presentations', 'talent/talent_blog', 'talent/projects',
    ]);
    expect(r.body.collections[2]).toMatchObject({ code: 'publications', label: 'Publications', path_prefix: '/publications/', list_style: 'by_year', fields: ['venue', 'year', 'doi', 'external_url'], entries: {} });
    expect((await t.call('GET', '/api/collections?site=talent')).body.collections).toHaveLength(2);
    expect((await t.call('POST', '/api/collections', { code: 'x' })).status).toBe(404);
  });

  it('create: entries need a collection of the same site; the path is prefix + slug', async () => {
    const t = await setup();
    const make = (b: Record<string, unknown>) => t.call('POST', '/api/content', { site: 'main', locale: 'en', title: 'Paper', ...b });
    expect((await make({ kind: 'entry' })).body.error).toBe('collection_required');
    expect((await make({ kind: 'page', collection: 'blog' })).body.error).toBe('collection_entries_only');
    expect((await make({ collection: 'projects' })).body.error).toBe('collection_other_site');
    expect((await make({ collection: 'nope' })).body.error).toBe('unknown_collection');
    expect((await make({ kind: 'post' })).body.error).toBe('unknown_kind');
    const r = await make({ collection: 'publications' });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ kind: 'entry', collection: 'publications', path: '/publications/paper/', manual_position: 1 });
    const es = await t.call('POST', '/api/content', { site: 'main', locale: 'es', collection: 'blog', title: 'Hola' });
    expect(es.body.item.path).toBe('/es/blog/hola/');
    // Entries have no place in the page tree.
    const home = await t.create('home', 'Home');
    expect((await make({ collection: 'blog', title: 'Child', parent_uuid: home.uuid })).body.error).toBe('parent_kind_not_allowed');
    expect((await t.call('GET', '/api/content/tree?site=main&locale=en')).body.tree.map((n: { uuid: string }) => n.uuid)).toEqual([home.uuid]);
  });

  it("fields: each collection takes only its own picks from the menu", async () => {
    const t = await setup();
    const pub = await t.create('entry', 'Paper', { collection: 'publications', data: { fields: { venue: 'Journal', year: 2025, doi: '10.1/x' } } });
    expect(pub.data.fields).toEqual({ venue: 'Journal', year: 2025, doi: '10.1/x' });
    const bad = await t.call('PATCH', `/api/content/${pub.uuid}`, { row_version: 1, data: { fields: { event_date: '2027-01-01' } } });
    expect(bad.status).toBe(422);
    expect(bad.body.issues).toContainEqual({ path: 'fields.', message: 'unknown_field' });
    const talk = await t.create('entry', 'Talk', { collection: 'presentations', data: { fields: { event_name: 'Conf', event_date: '2027-01-01' } } });
    expect(talk.data.fields).toMatchObject({ event_date: '2027-01-01' });
    expect((await t.call('PATCH', `/api/content/${talk.uuid}`, { row_version: 1, data: { fields: { event_date: 'soon' } } })).status).toBe(422);
    expect((await t.call('PATCH', `/api/content/${talk.uuid}`, { row_version: 1, data: { fields: { slides_url: 'javascript:alert(1)' } } })).status).toBe(422);
    // A media field of the collection is checked like any media reference.
    expect((await t.call('POST', '/api/content', { site: 'main', locale: 'en', collection: 'portfolio', title: 'P', data: { fields: { cover_image: '00000000-0000-7000-8000-000000000999' } } })).body.issues).toEqual([{ path: '00000000-0000-7000-8000-000000000999', message: 'unknown_media' }]);
    const m = t.addMedia();
    const piece = await t.create('entry', 'Piece', { collection: 'portfolio', data: { fields: { cover_image: m } } });
    expect(t.count('media_usage', 'content_item_key = (SELECT content_item_key FROM content_item WHERE content_item_uuid = ?)', piece.uuid)).toBe(1);
  });

  it('list and search filter by collection; curated lists come in drag order', async () => {
    const t = await setup();
    await t.create('entry', 'Post one');
    const paper = await t.create('entry', 'Paper one', { collection: 'publications' });
    const r = await t.call('GET', '/api/content?collection=publications');
    expect(r.body.items.map((i: { uuid: string }) => i.uuid)).toEqual([paper.uuid]);
    expect(r.body.items[0]).toMatchObject({ collection: 'publications', fields: {} });
    expect((await t.call('GET', '/api/content?collection=nope')).body.error).toBe('unknown_collection');
    expect((await t.call('GET', '/api/content?order=manual')).body.error).toBe('collection_required');
    const s = await t.call('GET', '/api/search?q=one&collection=publications');
    expect(s.body.results.map((h: { uuid: string; collection: string }) => [h.uuid, h.collection])).toEqual([[paper.uuid, 'publications']]);
    expect((await t.call('GET', '/api/search?q=one&collection=nope')).body.error).toBe('unknown_collection');
  });

  it('curated reorder: one row changes, stale versions and non-entries are refused, published lists purge', async () => {
    const t = await setup();
    const mk = async (title: string) => (await t.call('POST', '/api/content', { site: 'talent', locale: 'en', collection: 'projects', title })).body.item;
    const a = await mk('A');
    const b = await mk('B');
    const c = await mk('C');
    const order = async () => (await t.call('GET', '/api/content?collection=projects&order=manual')).body.items.map((i: { title: string }) => i.title);
    expect(await order()).toEqual(['A', 'B', 'C']);
    const r = await t.call('POST', `/api/content/${c.uuid}/position`, { row_version: c.row_version, before_uuid: a.uuid });
    expect(r.body.changed).toBe(true);
    expect(await order()).toEqual(['C', 'A', 'B']);
    expect((await t.call('POST', `/api/content/${a.uuid}/position`, { row_version: a.row_version, before_uuid: null })).body.changed).toBe(true);
    expect(await order()).toEqual(['C', 'B', 'A']);
    expect((await t.call('POST', `/api/content/${b.uuid}/position`, { row_version: 99, before_uuid: null })).body.error).toBe('stale_row_version');
    expect((await t.call('POST', `/api/content/${b.uuid}/position`, { row_version: b.row_version, before_uuid: '00000000-0000-7000-8000-000000000001' })).body.error).toBe('unknown_sibling');
    const page = await t.create('page', 'Page');
    expect((await t.call('POST', `/api/content/${page.uuid}/position`, { row_version: 1, before_uuid: null })).body.error).toBe('not_an_entry');
    // A published entry's move clears its collection's cached lists.
    const live = (await t.publish(await t.get(b.uuid))).body.item;
    await t.call('POST', `/api/content/${b.uuid}/position`, { row_version: live.row_version, before_uuid: c.uuid });
    const tags = JSON.parse(t.q<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key DESC LIMIT 1')[0]!.cache_tags_json);
    expect(tags).toEqual(['collection:projects', `item:${b.uuid}`]);
    expect(await order()).toEqual(['B', 'C', 'A']);
    expect(t.count('audit_log', "action_code = 'content.reorder'")).toBe(3);
  });

  it('collection_list blocks name a collection of the same site; the style override is from the list styles', async () => {
    const t = await setup();
    const page = await t.create('page', 'Talks');
    const save = (blocks: unknown[]) => t.call('PATCH', `/api/content/${page.uuid}`, { row_version: 1, data: { blocks } });
    expect((await save([{ type: 'collection_list', collection: 'nope' }])).body.issues).toEqual([{ path: 'nope', message: 'unknown_collection' }]);
    expect((await save([{ type: 'collection_list', collection: 'projects' }])).body.issues).toEqual([{ path: 'projects', message: 'unknown_collection' }]);
    expect((await save([{ type: 'collection_list', collection: 'presentations', style: 'carousel' }])).status).toBe(422);
    expect((await save([{ type: 'collection_list', collection: 'presentations', limit: 500 }])).status).toBe(422);
    const ok = await save([...body('Intro'), { type: 'collection_list', collection: 'presentations', style: 'feed' }]);
    expect(ok.status).toBe(200);
    expect(ok.body.item.data.blocks[1]).toEqual({ type: 'collection_list', collection: 'presentations', limit: 6, style: 'feed' });
  });

  it('export carries the collections and each entry its collection', async () => {
    const t = await setup();
    await t.create('entry', 'Paper', { collection: 'publications' });
    const r = await t.call('GET', '/api/export?site=main');
    const main = r.body.sites[0];
    expect(main.collections.map((c: { code: string }) => c.code)).toEqual(['blog', 'portfolio', 'publications', 'presentations']);
    expect(main.items[0]).toMatchObject({ kind: 'entry', collection: 'publications', manual_position: 1 });
  });
});
