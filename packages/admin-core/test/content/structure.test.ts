import { describe, expect, it } from 'vitest';
import { CLAUDE, setup } from './harness.ts';

type T = Awaited<ReturnType<typeof setup>>;
const lastTags = (t: T) => JSON.parse(t.one<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key DESC LIMIT 1').cache_tags_json) as string[];

describe('tags', () => {
  it('create, list with usage, rename, slug clash, delete (links removed), stale', async () => {
    const t = await setup();
    const r = await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: 'Big News' });
    expect(r.status).toBe(201);
    expect(r.body.tag.slug).toBe('big-news');
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: 'Other', slug: 'big-news' })).body.error).toBe('slug_taken');
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'es', display: 'Big News' })).status).toBe(201); // per locale
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'fr', display: 'x' })).body.error).toBe('unknown_locale');
    const post = await t.create('entry', 'Tagged', { data: { tag_uuids: [r.body.tag.uuid] } });
    expect((await t.call('GET', '/api/tags?site=main&locale=en')).body.tags).toMatchObject([{ slug: 'big-news', uses: 1 }]);
    expect((await t.call('PATCH', `/api/tags/${r.body.tag.uuid}`, { row_version: 1, display: 'Bigger News' })).body.changed).toBe(true);
    expect(lastTags(t)).toEqual(['site:main', 'locale:en', 'collection:blog']);
    expect((await t.call('PATCH', `/api/tags/${r.body.tag.uuid}`, { row_version: 1, display: 'Stale' })).body.error).toBe('stale_row_version');
    // A tag belongs to one collection: same slug elsewhere is fine, other collections cannot carry it, the list filters.
    const other = await t.call('POST', '/api/tags', { site: 'main', collection: 'portfolio', locale: 'en', display: 'Big News' });
    expect(other.status).toBe(201);
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'projects', locale: 'en', display: 'x' })).body.error).toBe('collection_other_site');
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'nope', locale: 'en', display: 'x' })).body.error).toBe('unknown_collection');
    expect((await t.call('GET', '/api/tags?site=main&locale=en&collection=portfolio')).body.tags.map((x: { uuid: string }) => x.uuid)).toEqual([other.body.tag.uuid]);
    const piece = await t.create('entry', 'Piece', { collection: 'portfolio' });
    expect((await t.call('PATCH', `/api/content/${piece.uuid}`, { row_version: 1, data: { tag_uuids: [r.body.tag.uuid] } })).body.issues).toEqual([{ path: r.body.tag.uuid, message: 'unknown_tag' }]);
    expect((await t.call('DELETE', `/api/tags/${r.body.tag.uuid}`)).status).toBe(422);
    expect((await t.call('DELETE', `/api/tags/${r.body.tag.uuid}?row_version=2`)).body.deleted).toBe(true);
    expect(t.count('content_tag')).toBe(0);
    expect((await t.call('GET', '/api/tags?site=main&locale=en&collection=blog')).body.tags).toEqual([]);
    expect((await t.call('GET', `/api/content/${post.uuid}`)).body.item.data.tag_uuids).toEqual([]);
  });

  it('Claude cannot change tags', async () => {
    const t = await setup();
    expect((await t.call('POST', '/api/tags', { site: 'main', collection: 'blog', locale: 'en', display: 'x' }, CLAUDE)).status).toBe(403);
  });
});

describe('authors', () => {
  it('create, bio per locale, links must be https, update, delete', async () => {
    const t = await setup();
    const media = t.addMedia();
    const r = await t.call('POST', '/api/authors', { site: 'main', display_name: 'Ada Lovelace', bio: { en: 'Maths', es: 'Matemáticas' }, avatar_media_uuid: media, links: [{ label: 'Site', url: 'https://ada.example' }] });
    expect(r.status).toBe(201);
    expect(r.body.author).toMatchObject({ slug: 'ada-lovelace', bio: { es: 'Matemáticas' }, avatar_media_uuid: media });
    expect((await t.call('POST', '/api/authors', { site: 'main', display_name: 'Bad', links: [{ label: 'x', url: 'javascript:alert(1)' }] })).status).toBe(422);
    expect((await t.call('POST', '/api/authors', { site: 'main', display_name: 'Ada Lovelace' })).body.error).toBe('slug_taken');
    expect((await t.call('POST', '/api/authors', { site: 'main', display_name: 'Z', avatar_media_uuid: '01900000-0000-7000-8000-0000000000aa' })).body.error).toBe('unknown_media');
    const post = await t.create('entry', 'By Ada', { data: { author_uuids: [r.body.author.uuid] } });
    expect((await t.call('PATCH', `/api/authors/${r.body.author.uuid}`, { row_version: 1, display_name: 'Ada King' })).body.changed).toBe(true);
    expect((await t.call('GET', '/api/authors?site=main')).body.authors[0].display_name).toBe('Ada King');
    expect((await t.call('DELETE', `/api/authors/${r.body.author.uuid}?row_version=2`)).body.deleted).toBe(true);
    expect(t.count('content_author')).toBe(0);
    expect((await t.call('GET', `/api/content/${post.uuid}`)).body.item.data.author_uuids).toEqual([]);
  });
});

describe('menus', () => {
  it('items point at content (same site, locale, menu-allowed kind) or an https URL', async () => {
    const t = await setup();
    const menu = (await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'header', display: 'Header' })).body.menu;
    expect((await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'header' })).body.error).toBe('menu_exists');
    const page = await t.create('page', 'About');
    const post = await t.create('landing', 'A landing page');
    const es = (await t.call('POST', '/api/content', { site: 'main', locale: 'es', kind: 'page', title: 'Sobre' })).body.item;
    const add = (b: Record<string, unknown>) => t.call('POST', `/api/menus/${menu.uuid}/items`, b);
    expect((await add({ content_uuid: page.uuid })).status).toBe(201);
    expect((await add({ content_uuid: post.uuid })).body.error).toBe('kind_not_menu_allowed');
    expect((await add({ content_uuid: es.uuid })).body.error).toBe('content_other_site_or_locale');
    expect((await add({ external_url: 'http://insecure.example' })).status).toBe(422);
    expect((await add({ content_uuid: page.uuid, external_url: 'https://x.example' })).status).toBe(422);
    const ext = await add({ label: 'Docs', external_url: 'https://docs.example', is_new_tab: true });
    expect(ext.body.item).toMatchObject({ label: 'Docs', is_new_tab: true });
    const listed = (await t.call('GET', '/api/menus?site=main&locale=en')).body.menus[0];
    expect(listed.items.map((i: { content_title: string | null; external_url: string | null }) => i.content_title ?? i.external_url)).toEqual(['About', 'https://docs.example']);
    expect(lastTags(t)).toEqual(['menu:header']);
  });

  it('reorders and nests (depth capped), refuses cycles; a published page in a menu adds the menu tag to its purge', async () => {
    const t = await setup();
    const menu = (await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'footer' })).body.menu;
    const pages = [await t.create('page', 'One'), await t.create('page', 'Two'), await t.create('page', 'Three'), await t.create('page', 'Four')];
    const ids: string[] = [];
    for (const p of pages) ids.push((await t.call('POST', `/api/menus/${menu.uuid}/items`, { content_uuid: p.uuid })).body.item.uuid);
    const re = await t.call('POST', `/api/menus/${menu.uuid}/items/reorder`, { order: [{ uuid: ids[1], parent_uuid: null }, { uuid: ids[0], parent_uuid: ids[1] }, { uuid: ids[2], parent_uuid: ids[0] }] });
    expect(re.body.reordered).toBe(3);
    const items = (await t.call('GET', '/api/menus?site=main')).body.menus[0].items as { uuid: string; parent_uuid: string | null }[];
    expect(items.find((i) => i.uuid === ids[0])!.parent_uuid).toBe(ids[1]);
    const deep = await t.call('POST', `/api/menus/${menu.uuid}/items/reorder`, { order: [{ uuid: ids[3], parent_uuid: ids[2] }] });
    expect(deep.body.error).toBe('menu_too_deep');
    const cyc = await t.call('POST', `/api/menus/${menu.uuid}/items/reorder`, { order: [{ uuid: ids[1], parent_uuid: ids[0] }] });
    expect(['parent_cycle', 'menu_too_deep']).toContain(cyc.body.error);
    expect((await t.call('POST', `/api/menus/${menu.uuid}/items/reorder`, { order: [{ uuid: ids[0], parent_uuid: ids[0] }] })).body.error).toBe('parent_cycle');
    expect((await t.call('POST', `/api/menus/${menu.uuid}/items/reorder`, { order: [{ uuid: '01900000-0000-7000-8000-0000000000ab', parent_uuid: null }] })).body.error).toBe('unknown_item');
    await t.publish(pages[0]!);
    expect(lastTags(t)).toContain('menu:footer');
  });

  it('edit and delete an entry (children move to the top), delete the menu; stale versions refused', async () => {
    const t = await setup();
    const menu = (await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'extra' })).body.menu;
    const a = (await t.call('POST', `/api/menus/${menu.uuid}/items`, { external_url: 'https://a.example', label: 'A' })).body.item;
    const b = (await t.call('POST', `/api/menus/${menu.uuid}/items`, { external_url: 'https://b.example', label: 'B', parent_uuid: a.uuid })).body.item;
    expect((await t.call('PATCH', `/api/menus/${menu.uuid}/items/${a.uuid}`, { row_version: 1, label: 'Alpha' })).body.changed).toBe(true);
    expect((await t.call('PATCH', `/api/menus/${menu.uuid}/items/${a.uuid}`, { row_version: 1, label: 'Stale' })).body.error).toBe('stale_row_version');
    expect((await t.call('PATCH', `/api/menus/${menu.uuid}/items/${a.uuid}`, { row_version: 2, external_url: 'https://z.example' })).body.changed).toBe(true);
    expect((await t.call('DELETE', `/api/menus/${menu.uuid}/items/${a.uuid}?row_version=3`)).body.deleted).toBe(true);
    const items = (await t.call('GET', '/api/menus?site=main')).body.menus[0].items;
    expect(items).toMatchObject([{ uuid: b.uuid, parent_uuid: null }]);
    expect((await t.call('PATCH', `/api/menus/${menu.uuid}`, { row_version: 1, display: 'Extras' })).body.changed).toBe(true);
    expect((await t.call('DELETE', `/api/menus/${menu.uuid}?row_version=2`)).body.deleted).toBe(true);
    expect((await t.call('GET', '/api/menus?site=main')).body.menus).toEqual([]);
    expect((await t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'extra' }, CLAUDE)).status).toBe(403);
  });
});

describe('snippets', () => {
  it('CRUD, no nesting, edit purges its tag, usage list, delete refused while in use', async () => {
    const t = await setup();
    const s = (await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA', blocks: [{ type: 'button', label: 'Call', url: '/contact/' }] })).body.snippet;
    expect(s).toMatchObject({ display: 'CTA', row_version: 1, uses: 0 });
    expect((await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'Nest', blocks: [{ type: 'snippet', snippet_uuid: s.uuid }] })).status).toBe(422);
    expect((await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'Bad', blocks: [{ type: 'button', label: 'x', url: 'javascript:alert(1)' }] })).status).toBe(422);
    const page = await t.create('page', 'Uses CTA', { data: { blocks: [{ type: 'snippet', snippet_uuid: s.uuid }] } });
    expect((await t.call('GET', `/api/snippets/${s.uuid}/usage`)).body.usage).toMatchObject([{ uuid: page.uuid, title: 'Uses CTA' }]);
    expect((await t.call('GET', '/api/snippets?site=main&locale=en')).body.snippets[0].uses).toBe(1);
    const up = await t.call('PATCH', `/api/snippets/${s.uuid}`, { row_version: 1, blocks: [{ type: 'divider' }] });
    expect(up.body.changed).toBe(true);
    expect(lastTags(t)).toEqual([`snippet:${s.uuid}`]);
    expect((await t.call('PATCH', `/api/snippets/${s.uuid}`, { row_version: 1, display: 'Stale' })).body.error).toBe('stale_row_version');
    const del = await t.call('DELETE', `/api/snippets/${s.uuid}?row_version=2`);
    expect(del.status).toBe(409);
    expect(del.body.error).toBe('in_use');
    await t.call('POST', `/api/content/${page.uuid}/trash`, { row_version: 1 });
    expect((await t.call('DELETE', `/api/snippets/${s.uuid}?row_version=2`)).body.deleted).toBe(true);
    expect((await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'x' }, CLAUDE)).status).toBe(403);
  });

  it('a translation joins the same group once per locale', async () => {
    const t = await setup();
    const en = (await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA' })).body.snippet;
    const es = await t.call('POST', '/api/snippets', { site: 'main', locale: 'es', display: 'CTA es', translation_uuid: en.translation_uuid });
    expect(es.body.snippet.translation_uuid).toBe(en.translation_uuid);
    expect((await t.call('POST', '/api/snippets', { site: 'main', locale: 'es', display: 'again', translation_uuid: en.translation_uuid })).body.error).toBe('translation_exists');
    expect((await t.call('POST', '/api/snippets', { site: 'main', locale: 'es', display: 'x', translation_uuid: '01900000-0000-7000-8000-0000000000ac' })).body.error).toBe('unknown_translation');
  });
});

describe('site settings and the code-injection allow-list', () => {
  const patch = (t: T, updates: unknown[], actor?: string) => t.call('PATCH', '/api/site-settings', { site: 'main', updates }, actor);
  const version = async (t: T, code: string) => (await t.call('GET', '/api/site-settings?site=main')).body.settings[code].row_version as number;

  it('reads defaults and saves name, SEO and social links', async () => {
    const t = await setup();
    const g = await t.call('GET', '/api/site-settings?site=main');
    expect(g.body.settings.seo_title_pattern).toEqual({ value: '%s', row_version: 1 });
    const r = await patch(t, [{ code: 'site_name', value: 'Acme', row_version: 1 }, { code: 'seo_title_pattern', value: '%s | Acme', row_version: 1 }, { code: 'social_links', value: [{ network: 'mastodon', url: 'https://m.example/@a' }], row_version: 1 }]);
    expect(r.body.updated.sort()).toEqual(['seo_title_pattern', 'site_name', 'social_links']);
    expect((await t.call('GET', '/api/site-settings?site=main')).body.settings.site_name).toEqual({ value: 'Acme', row_version: 2 });
    expect(lastTags(t)).toEqual(['settings', 'site:main']);
    expect((await patch(t, [{ code: 'site_name', value: 'X', row_version: 1 }])).body.error).toBe('stale_row_version');
    expect((await patch(t, [{ code: 'seo_title_pattern', value: 'no placeholder', row_version: 2 }])).status).toBe(422);
    expect((await patch(t, [{ code: 'social_links', value: [{ network: 'x', url: 'http://insecure.example' }], row_version: 2 }])).status).toBe(422);
    expect((await patch(t, [{ code: 'nope', value: 1, row_version: 1 }])).body.issues[0].message).toBe('unknown_setting');
    expect((await patch(t, [{ code: 'site_name', value: 'a', row_version: 2 }, { code: 'site_name', value: 'b', row_version: 2 }])).body.issues[0].message).toBe('duplicate_setting');
  });

  it('the allow-list takes bare https origins only', async () => {
    const t = await setup();
    const v = await version(t, 'code_injection_script_origins');
    for (const bad of ['http://cdn.example.com', 'https://cdn.example.com/lib', '*.example.com', 'https://*.example.com', 'https://user@cdn.example.com', 'javascript:alert(1)', 'cdn.example.com', '<script>x</script>', 'https://']) {
      const r = await patch(t, [{ code: 'code_injection_script_origins', value: [bad], row_version: v }]);
      expect(r.status, bad).toBe(422);
    }
    expect(t.one("SELECT value_json FROM site_setting WHERE setting_code = 'code_injection_script_origins' AND site_key = 1")).toEqual({ value_json: '[]' });
    const ok = await patch(t, [{ code: 'code_injection_script_origins', value: ['https://cdn.example.com', 'HTTPS://Stats.Example.com:8443'], row_version: v }]);
    expect(ok.body.updated).toEqual(['code_injection_script_origins']);
    expect((await t.call('GET', '/api/site-settings?site=main')).body.settings.code_injection_script_origins.value).toEqual(['https://cdn.example.com', 'https://stats.example.com:8443']);
  });

  it('scripts must be https URLs on an allowed origin; inline code is rejected', async () => {
    const t = await setup();
    const vo = await version(t, 'code_injection_script_origins');
    const vh = await version(t, 'header_scripts');
    const noOrigin = await patch(t, [{ code: 'header_scripts', value: ['https://cdn.example.com/a.js'], row_version: vh }]);
    expect(noOrigin.body.issues[0].message).toBe('script_origin_not_allowed');
    // origin and script together in one request: origins are applied first
    const both = await patch(t, [{ code: 'header_scripts', value: ['https://cdn.example.com/a.js'], row_version: vh }, { code: 'code_injection_script_origins', value: ['https://cdn.example.com'], row_version: vo }]);
    expect(both.status).toBe(200);
    for (const bad of ['<script>alert(1)</script>', 'alert(1)', 'http://cdn.example.com/a.js', 'https://evil.example/a.js', 'https://cdn.example.com.evil.example/a.js', 'https://cdn.example.com', 'javascript:alert(1)', 'data:text/javascript,alert(1)', ' https://cdn.example.com/a.js', 'https://user:pw@cdn.example.com/a.js']) {
      const r = await patch(t, [{ code: 'footer_scripts', value: [bad], row_version: await version(t, 'footer_scripts') }]);
      expect(r.status, bad).toBe(422);
    }
    const ok = await patch(t, [{ code: 'footer_scripts', value: ['https://cdn.example.com/lib/b.js?v=2'], row_version: await version(t, 'footer_scripts') }]);
    expect(ok.status).toBe(200);
  });

  it('removing an origin that a script still uses is refused', async () => {
    const t = await setup();
    await patch(t, [{ code: 'code_injection_script_origins', value: ['https://cdn.example.com'], row_version: 1 }]);
    await patch(t, [{ code: 'header_scripts', value: ['https://cdn.example.com/a.js'], row_version: 1 }]);
    const r = await patch(t, [{ code: 'code_injection_script_origins', value: [], row_version: 2 }]);
    expect(r.status).toBe(422);
    expect(r.body.issues[0]).toMatchObject({ path: 'header_scripts.0', message: 'script_origin_not_allowed' });
  });

  it('the share image must exist; Claude can never change settings', async () => {
    const t = await setup();
    expect((await patch(t, [{ code: 'share_media_uuid', value: '01900000-0000-7000-8000-0000000000aa', row_version: 1 }])).body.error).toBe('unknown_media');
    expect((await patch(t, [{ code: 'share_media_uuid', value: t.addMedia(), row_version: 1 }])).status).toBe(200);
    expect((await patch(t, [{ code: 'site_name', value: 'Hacked', row_version: 1 }], CLAUDE)).status).toBe(403);
    expect(t.one("SELECT value_json FROM site_setting WHERE setting_code = 'site_name' AND site_key = 1")).toEqual({ value_json: '""' });
  });
});

describe('redirects', () => {
  it('adds a manual redirect, refuses clashes and chains, and removal marks it inactive', async () => {
    const t = await setup();
    const add = (from: string, to: string) => t.call('POST', '/api/redirects', { site: 'main', from_path: from, to });
    const r = await add('/old/', '/new/');
    expect(r.status).toBe(201);
    expect(r.body.redirect).toMatchObject({ from_path: '/old/', to: '/new/', http_status: 301, source: 'manual', active: true });
    expect((await add('/old/', '/other/')).body.error).toBe('redirect_exists');
    expect((await add('/new/', '/third/')).body.error).toBe('redirect_chain');
    expect((await add('/a/', '/old/')).body.error).toBe('redirect_chain');
    expect((await add('/x/', '/x/')).body.error).toBe('redirect_to_itself');
    expect((await add('/x?y=1', '/z/')).status).toBe(422);
    expect((await add('/x/', 'http://insecure.example')).status).toBe(422);
    expect((await add('/x/', '//evil.example')).status).toBe(422);
    expect((await add('/ext/', 'https://elsewhere.example/p')).status).toBe(201);
    await t.create('page', 'Live page');
    expect((await add('/live-page/', '/new/')).body.error).toBe('path_in_use');

    expect((await t.call('DELETE', `/api/redirects/${r.body.redirect.uuid}`)).status).toBe(422);
    expect((await t.call('DELETE', `/api/redirects/${r.body.redirect.uuid}?row_version=1`)).body.removed).toBe(true);
    expect(t.one('SELECT deleted_at_utc IS NOT NULL AS gone FROM site_redirect WHERE from_path = ?', '/old/')).toEqual({ gone: 1 });
    expect((await t.call('GET', '/api/redirects?site=main')).body.redirects.map((x: { from_path: string }) => x.from_path)).toEqual(['/ext/']);
    expect((await t.call('GET', '/api/redirects?site=main&inactive=1')).body.redirects).toHaveLength(2);
    expect((await add('/old/', '/new/')).status).toBe(201); // the path is free again
    expect((await t.call('POST', '/api/redirects', { site: 'main', from_path: '/c/', to: '/d/' }, CLAUDE)).status).toBe(403);
  });

  it('shows the automatic 301 a path change made', async () => {
    const t = await setup();
    const it = await t.create('page', 'Before');
    await t.publish(it);
    const live = await t.get(it.uuid);
    const edit = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: live.row_version, data: { slug: 'after' } });
    await t.publish(edit.body.item);
    expect((await t.call('GET', '/api/redirects?site=main')).body.redirects).toMatchObject([{ from_path: '/before/', to: '/after/', source: 'auto' }]);
  });

  it('404 suggestions come from the injected source and name the closest live page', async () => {
    const calls: unknown[] = [];
    const t = await setup({
      notFoundSource: async (site, limit) => {
        calls.push([site.site_code, limit]);
        return [{ path: '/abuot-us/', hits: 9 }, { path: '/nothing-like-it/', hits: 3 }, { path: '/about-us/', hits: 2 }, { path: '/gone/', hits: 1 }];
      },
    });
    const about = await t.create('page', 'About us');
    await t.publish(about);
    await t.call('POST', '/api/redirects', { site: 'main', from_path: '/gone/', to: '/about-us/' });
    const r = await t.call('GET', '/api/redirects/404-suggestions?site=main&limit=10');
    expect(calls).toEqual([['main', 10]]);
    expect(r.body.source).toBe('analytics');
    expect(r.body.suggestions).toEqual([
      { path: '/abuot-us/', hits: 9, suggestion: expect.objectContaining({ uuid: about.uuid, path: '/about-us/' }) },
      { path: '/nothing-like-it/', hits: 3, suggestion: null },
    ]);
    const bare = await setup();
    expect((await bare.call('GET', '/api/redirects/404-suggestions?site=main')).body).toEqual({ ok: true, source: 'unavailable', suggestions: [] });
  });
});
