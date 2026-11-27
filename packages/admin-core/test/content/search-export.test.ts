import { describe, expect, it } from 'vitest';
import { ftsQuery } from '../../src/modules/content/search.ts';
import { KINDS } from '@tpl/core/kinds';
import { body, CLAUDE, setup } from './harness.ts';

describe('search', () => {
  it('finds published items through FTS (diacritics folded) and drafts through LIKE, capped', async () => {
    const t = await setup();
    const pub = await t.create('entry', 'Café opening', { data: { blocks: body('Zebracorn parade downtown') } });
    await t.publish(pub);
    const draft = await t.create('page', 'Secret zebracorn plan');
    const other = await t.create('page', 'Unrelated');
    const r = await t.call('GET', '/api/search?q=zebracorn');
    expect(r.body.results.map((x: { uuid: string; source: string }) => [x.uuid, x.source])).toEqual([[pub.uuid, 'index'], [draft.uuid, 'content']]);
    expect(r.body.results[0].excerpt).toContain('[Zebracorn]');
    expect((await t.call('GET', '/api/search?q=cafe')).body.results.map((x: { uuid: string }) => x.uuid)).toContain(pub.uuid);
    expect((await t.call('GET', '/api/search?q=zebr')).body.results).toHaveLength(2); // prefix
    expect((await t.call('GET', '/api/search?q=unrel')).body.results.map((x: { uuid: string }) => x.uuid)).toEqual([other.uuid]);
    expect((await t.call('GET', '/api/search?q=zebracorn&limit=1')).body.results).toHaveLength(1);
    expect((await t.call('GET', '/api/search?q=zebracorn&locale=es')).body.results).toHaveLength(0);
    expect((await t.call('GET', '/api/search?q=zebracorn&site=talent')).body.results).toHaveLength(0);
    expect((await t.call('GET', '/api/search?q=z')).body.error).toBe('q_too_short');
  });

  it('searches the pending draft of a published page and never matches trashed items; odd input is safe', async () => {
    const t = await setup();
    const it = await t.create('page', 'Live title');
    await t.publish(it);
    const live = await t.get(it.uuid);
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: live.row_version, data: { summary: 'quokka only in the draft' } });
    expect((await t.call('GET', '/api/search?q=quokka')).body.results.map((x: { uuid: string }) => x.uuid)).toEqual([it.uuid]);
    for (const q of ['"; DROP TABLE content_item; --', 'a OR b', 'NEAR(', '100%', 'x'.repeat(200), "it's"]) expect((await t.call('GET', `/api/search?q=${encodeURIComponent(q)}`)).status, q).toBe(200);
    expect(t.count('content_item')).toBe(1);
    await t.call('POST', `/api/content/${it.uuid}/trash`, { row_version: (await t.get(it.uuid)).row_version });
    expect((await t.call('GET', '/api/search?q=quokka')).body.results).toEqual([]);
  });

  it('ftsQuery quotes words and prefixes the last', () => {
    expect(ftsQuery('Hello, wörld!')).toBe('"hello" "wörld"*');
    expect(ftsQuery('!!')).toBeNull();
  });
});

describe('export', () => {
  it('exports every site with content, drafts, tags, authors, menus, snippets, settings and redirects', async () => {
    const t = await setup();
    const tag = (await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: 'News' })).body.tag;
    const author = (await t.call('POST', '/api/authors', { site: 'main', display_name: 'Ada' })).body.author;
    const post = await t.create('entry', 'Exported', { data: { tag_uuids: [tag.uuid], author_uuids: [author.uuid], blocks: body('x') } });
    await t.publish(post);
    const live = await t.get(post.uuid);
    await t.call('PATCH', `/api/content/${post.uuid}`, { row_version: live.row_version, data: { summary: 'pending' } });
    const page = await t.create('page', 'In menu');
    const menu = (await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'header' })).body.menu;
    await t.call('POST', `/api/menus/${menu.uuid}/items`, { content_uuid: page.uuid });
    await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA' });
    await t.call('POST', '/api/redirects', { site: 'main', from_path: '/a/', to: '/b/' });
    const trashed = await t.create('page', 'Trashed');
    await t.call('POST', `/api/content/${trashed.uuid}/trash`, { row_version: 1 });

    const res = await t.call('GET', '/api/export');
    expect(res.body).toMatchObject({ format: 'tpl-admin-export', version: 1, exported_by: 'jerry@example.test', markdown: 'client_side' });
    expect(res.body.sites.map((s: { site_code: string }) => s.site_code)).toEqual(['main', 'talent']);
    const main = res.body.sites[0];
    expect(main.items.map((i: { title: string }) => i.title)).toEqual(['Exported', 'In menu']);
    expect(main.items[0]).toMatchObject({ status: 'published', tag_uuids: [tag.uuid], author_uuids: [author.uuid], draft: { summary: 'pending' }, kind: 'entry', collection: 'blog' });
    expect(main.tags).toHaveLength(1);
    expect(main.authors[0].display_name).toBe('Ada');
    expect(main.menus[0].items).toHaveLength(1);
    expect(main.snippets).toHaveLength(1);
    expect(main.redirects).toEqual([{ from_path: '/a/', to: '/b/', http_status: 301, source: 'manual' }]);
    expect(main.settings).toHaveProperty('code_injection_script_origins', []);
    expect(res.body.sites[1].items).toEqual([]);
    expect((await t.call('GET', '/api/export?trash=1&site=main')).body.sites[0].items).toHaveLength(3);
    expect((await t.call('GET', '/api/export?site=nope')).status).toBe(404);
  });
});

describe('kinds', () => {
  it('serves the kind specs with help text on every field', async () => {
    const t = await setup();
    const r = await t.call('GET', '/api/kinds');
    expect(r.body.kinds.map((k: { code: string }) => k.code)).toEqual(['home', 'page', 'landing', 'entry']);
    for (const k of r.body.kinds) for (const f of k.fields) expect(f.help, `${k.code}.${f.code}`).not.toBe('');
  });

  it('the code specs match the content_kind_catalog migration seed', async () => {
    const t = await setup();
    const rows = t.q<{ content_kind_code: string; parent_kinds_json: string; is_listable: number; is_menu_allowed: number; jsonld_type: string }>('SELECT * FROM content_kind_catalog ORDER BY sort_order');
    expect(rows.map((r) => r.content_kind_code)).toEqual(Object.keys(KINDS));
    for (const r of rows) {
      const k = KINDS[r.content_kind_code as keyof typeof KINDS];
      expect({ parents: JSON.parse(r.parent_kinds_json), listable: r.is_listable === 1, menu: r.is_menu_allowed === 1, ld: r.jsonld_type }, r.content_kind_code).toEqual({ parents: [...k.parents], listable: k.listable, menu: k.menu, ld: k.jsonld_type });
    }
  });
});

describe('human-only', () => {
  it('Claude may draft but cannot publish, schedule, trash, or change structure', async () => {
    const t = await setup();
    const it = await t.create('page', 'Draft', {}, CLAUDE);
    for (const [path, b] of [['publish', { row_version: 1 }], ['unpublish', { row_version: 1 }], ['schedule', { row_version: 1, publish_at: '2027-01-01T00:00:00Z' }], ['trash', { row_version: 1 }], ['restore', { row_version: 1 }]] as const)
      expect((await t.call('POST', `/api/content/${it.uuid}/${path}`, b, CLAUDE)).status, path).toBe(403);
    expect((await t.get(it.uuid)).status).toBe('draft');
  });
});
