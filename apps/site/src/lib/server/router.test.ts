import { describe, expect, it } from 'vitest';
import { fakeRateLimit } from '@tpl/admin-core/auth/ratelimit';
import { body, T0 } from '../../../../../packages/admin-core/test/content/harness.ts';
import { memoryBucket } from '../../../../../database/test-r2.ts';
import { mediaBase } from './content.ts';
import { pageOf, respOf, tagsOf, world, xmlElements } from './test-world.ts';

const lines = (txt: string) => txt.split('\n');

describe('host and locale routing', () => {
  it('chooses the site by Host, answers /health for any host, and 404s an unknown host', async () => {
    const w = await world();
    await w.publish('home', 'Welcome');
    const main = pageOf(await w.get('/'));
    expect(main.site.code).toBe('main');
    expect(main.built.view.item.title).toBe('Welcome');
    // the talent site has its own (empty) content
    expect(pageOf(await w.get('/', 'talent.localhost')).built.status).toBe(404);
    const unknown = respOf(await w.get('/', 'nope.example'));
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('x-content-type-options')).toBe('nosniff');
    const health = respOf(await w.get('/health', 'nope.example'));
    expect(await health.json()).toEqual({ ok: true, version: '9.9.9', template: '9.0.0' });
  });

  it('preview hosts render the site but are tagged as test data (noindex, even when launched)', async () => {
    const w = await world();
    await w.publish('home', 'Welcome');
    w.launch();
    w.t.sql.prepare("UPDATE site_catalog SET hosts_preview = '[\"stage.main.test\"]' WHERE site_code = 'main'").run();
    const { resetSiteCache } = await import('./site.ts');
    resetSiteCache();
    const live = pageOf(await w.get('/'));
    expect(live.site.is_preview).toBe(false);
    expect(live.headers.get('x-robots-tag')).toBeNull();
    const stage = pageOf(await w.get('/', 'stage.main.test'));
    expect(stage.site).toMatchObject({ code: 'main', is_preview: true });
    expect(stage.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('serves the default locale unprefixed and other locales under /es/', async () => {
    const w = await world();
    const home = await w.publish('home', 'Home');
    const about = await w.publish('page', 'About', { parent_uuid: home.uuid, data: { blocks: body('English') } });
    const homeEs = (await w.t.call('POST', `/api/content/${home.uuid}/translations`, { locale: 'es' })).body.item;
    const aboutEs = (await w.t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'es' })).body.item;
    await w.t.call('PATCH', `/api/content/${aboutEs.uuid}`, { row_version: aboutEs.row_version, data: { title: 'Acerca', blocks: body('Español') } });
    await w.t.publish(homeEs);
    await w.t.publish((await w.t.get(aboutEs.uuid)));
    const en = pageOf(await w.get('/about/'));
    expect(en.built.view).toMatchObject({ locale: 'en', item: { title: 'About' } });
    const es = pageOf(await w.get('/es/about/'));
    expect(es.built.view).toMatchObject({ locale: 'es', item: { title: 'Acerca' } });
    expect(es.built.view.chrome.homeHref).toBe('/es/');
    expect(es.built.view.chrome.alternates).toEqual([{ locale: 'en', href: '/about/' }]);
    expect(pageOf(await w.get('/es/')).built.view.item.title).toBe('Home');
    // the default locale has no prefix: /en/about/ is not a page
    expect(pageOf(await w.get('/en/about/')).built.status).toBe(404);
    // a missing trailing slash is fixed with a 301
    const slash = respOf(await w.get('/es/about'));
    expect([slash.status, slash.headers.get('location')]).toEqual([301, '/es/about/']);
  });
});

describe('rendering from published columns only', () => {
  it('drafts, pending drafts, unpublished and trashed items are never shown', async () => {
    const w = await world();
    const draft = await w.t.create('page', 'Secret draft', { slug: 'secret' });
    expect(pageOf(await w.get('/secret/')).built.status).toBe(404);
    const live = await w.publish('page', 'Public', { slug: 'public', data: { blocks: body('v1') } });
    // a pending draft stays invisible; the live columns still show
    await w.t.call('PATCH', `/api/content/${live.uuid}`, { row_version: live.row_version, data: { title: 'Public v2', blocks: body('v2 draft') } });
    const shown = pageOf(await w.get('/public/')).built.view.item;
    expect(shown.title).toBe('Public');
    expect(JSON.stringify(shown.blocks)).toContain('v1');
    expect(JSON.stringify(shown.blocks)).not.toContain('v2 draft');
    // unpublish -> 404
    const cur = await w.t.get(live.uuid);
    await w.t.call('POST', `/api/content/${live.uuid}/unpublish`, { row_version: cur.row_version });
    expect(pageOf(await w.get('/public/')).built.status).toBe(404);
    // trash -> 404
    const other = await w.publish('page', 'Trashed', { slug: 'trashed' });
    expect(pageOf(await w.get('/trashed/')).built.status).toBe(200);
    w.t.sql.prepare("UPDATE content_item SET deleted_at_utc = '2026-11-26T12:00:00.000Z' WHERE content_item_uuid = ?").run(other.uuid);
    expect(pageOf(await w.get('/trashed/')).built.status).toBe(404);
    expect(draft.status).toBe('draft');
  });

  it('sanitizes rich text again on render, whatever is stored', async () => {
    const w = await world();
    const p = await w.publish('page', 'Dirty', { slug: 'dirty', data: { blocks: body('clean') } });
    w.t.sql.prepare('UPDATE content_item SET blocks_json = ? WHERE content_item_uuid = ?').run(JSON.stringify([{ type: 'rich_text', html: '<p onclick="x()">hi</p><script>alert(1)</script><a href="javascript:alert(1)">z</a>' }, { type: 'bogus' }]), p.uuid);
    const blocks = pageOf(await w.get('/dirty/')).built.view.item.blocks;
    expect(blocks).toHaveLength(1);
    const html = (blocks[0] as { html: string }).html;
    expect(html).not.toMatch(/script|onclick|javascript:/i);
    expect(html).toContain('hi');
  });

  it('resolves entries by collection prefix and lists them at the index in each style', async () => {
    const w = await world();
    await w.t.sql.prepare('UPDATE collection SET page_size = 2 WHERE collection_code = ?').run('blog');
    const mk = (title: string, at: string, extra: Record<string, unknown> = {}) => w.publish('entry', title, extra).then((it) => (w.t.sql.prepare('UPDATE content_item SET published_at_utc = ?, first_published_at_utc = ? WHERE content_item_uuid = ?').run(at, at, it.uuid), it));
    await mk('Post A', '2026-01-01T00:00:00.000Z');
    await mk('Post B', '2026-02-01T00:00:00.000Z');
    await mk('Post C', '2026-03-01T00:00:00.000Z');
    // entry path routing
    const post = pageOf(await w.get('/blog/post-a/'));
    expect(post.built.view.item).toMatchObject({ kind: 'entry', title: 'Post A', path: '/blog/post-a/' });
    // feed list: newest first, paged by page_size, ?page= in the URL
    const p1 = pageOf(await w.get('/blog/'));
    expect(p1.built.view.collections.blog!.entries.map((e) => e.title)).toEqual(['Post C', 'Post B']);
    expect(p1.built.view.list).toMatchObject({ page: 1, pages: 2, nextHref: '/blog/?page=2', prevHref: '' });
    const p2 = pageOf(await w.get('/blog/?page=2'));
    expect(p2.built.view.collections.blog!.entries.map((e) => e.title)).toEqual(['Post A']);
    expect(p2.built.view.list).toMatchObject({ page: 2, prevHref: '/blog/' });
    expect(pageOf(await w.get('/blog/?page=9')).built.status).toBe(404);
    expect(p1.built.view.list!.feeds.map((f) => f.href.split('/').pop())).toEqual(['feed.xml', 'atom.xml', 'feed.json']);

    // by_year (publications): grouped data the theme groups; upcoming/past (presentations) uses event dates
    await w.publish('entry', 'Paper', { collection: 'publications', data: { fields: { year: 2024, venue: 'J. Tests' } } });
    const pubs = pageOf(await w.get('/publications/')).built.view;
    expect(pubs.collections.publications).toMatchObject({ list_style: 'by_year', entries: [{ title: 'Paper', fields: { year: 2024 } }] });
    await w.publish('entry', 'Future talk', { collection: 'presentations', data: { fields: { event_date: '2999-01-01', event_name: 'Conf' } } });
    await w.publish('entry', 'Old talk', { collection: 'presentations', data: { fields: { event_date: '2020-05-05' } } });
    const talks = pageOf(await w.get('/presentations/')).built.view;
    expect(talks.collections.presentations!.entries.map((e) => e.title).sort()).toEqual(['Future talk', 'Old talk']);
    expect(talks.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // curated (talent projects): drag order, no paging
    const mkp = async (title: string) => (await w.t.call('POST', '/api/content', { site: 'talent', locale: 'en', collection: 'projects', title })).body.item;
    const [a, b] = [await mkp('A'), await mkp('B')];
    for (const it of [a, b]) await w.t.publish(await w.t.get(it.uuid));
    await w.t.call('POST', `/api/content/${b.uuid}/position`, { row_version: (await w.t.get(b.uuid)).row_version, before_uuid: a.uuid });
    const projects = pageOf(await w.get('/projects/', 'talent.localhost')).built.view;
    expect(projects.collections.projects!.entries.map((e) => e.title)).toEqual(['B', 'A']);
    expect(projects.list).toMatchObject({ pages: 1 });
  });

  it('a collection_list block lists its collection on a page; snippets, menus and forms come with it', async () => {
    const w = await world();
    const snip = (await w.t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA', blocks: [{ type: 'rich_text', html: '<p>Call us</p>' }] })).body.snippet;
    await w.publish('entry', 'Talk one', { collection: 'presentations', data: { fields: { event_date: '2999-01-01' } } });
    const form = '019a0000-0000-7000-8000-000000000501';
    w.t.sql.prepare("INSERT INTO form_definition (form_definition_uuid, site_key, form_code, display, fields_json, settings_json) VALUES (?, (SELECT site_key FROM site_catalog WHERE site_code = 'main'), 'contact', 'Contact', ?, '{}')").run(form, JSON.stringify([{ name: 'email', type: 'email', label_json: { en: 'Email' }, required: true }]));
    const page = await w.publish('page', 'Talks', { slug: 'talks', data: { blocks: [{ type: 'collection_list', collection: 'presentations', limit: 5 }, { type: 'snippet', snippet_uuid: snip.uuid }, { type: 'form', form_uuid: form }] } });
    const o = pageOf(await w.get('/talks/'));
    expect(o.built.view.collections.presentations!.entries.map((e) => e.title)).toEqual(['Talk one']);
    expect(o.built.view.snippets[snip.uuid]).toHaveLength(1);
    expect(o.built.view.forms[form]!.fields[0]!.name).toBe('email');
    expect(page.path).toBe('/talks/');
  });

  it('header and footer menus: published targets only, children nested, labels from the item', async () => {
    const w = await world();
    const home = await w.publish('home', 'Home');
    const about = await w.publish('page', 'About', { parent_uuid: home.uuid });
    const hidden = await w.t.create('page', 'Hidden', { parent_uuid: home.uuid });
    const menu = (await w.t.call('POST', '/api/menus', { site: 'main', locale: 'en', menu_code: 'header' })).body.menu;
    await w.t.call('POST', `/api/menus/${menu.uuid}/items`, { content_uuid: about.uuid });
    await w.t.call('POST', `/api/menus/${menu.uuid}/items`, { content_uuid: hidden.uuid });
    await w.t.call('POST', `/api/menus/${menu.uuid}/items`, { external_url: 'https://example.org/x', label: 'Elsewhere' });
    const nav = pageOf(await w.get('/')).built.view.chrome.menus;
    expect(nav.header.map((m) => [m.label, m.href])).toEqual([['About', '/about/'], ['Elsewhere', 'https://example.org/x']]);
    expect(nav.footer).toEqual([]);
  });
});

describe('redirects and the 404', () => {
  it('a renamed slug answers 301 from the old path; a manual redirect too; redirects win over the 404', async () => {
    const w = await world();
    const page = await w.publish('page', 'Old name', { slug: 'old-name' });
    expect(pageOf(await w.get('/old-name/')).built.status).toBe(200);
    const patched = await w.t.call('PATCH', `/api/content/${page.uuid}`, { row_version: page.row_version, data: { slug: 'new-name' } });
    expect(patched.status).toBe(200);
    await w.t.publish(await w.t.get(page.uuid));
    const moved = respOf(await w.get('/old-name/'));
    expect([moved.status, moved.headers.get('location')]).toEqual([301, '/new-name/']);
    expect(tagsOf(await w.get('/old-name/'))).toEqual(expect.arrayContaining(['site:main', 'locale:en']));
    expect(pageOf(await w.get('/new-name/')).built.view.item.title).toBe('Old name');
    await w.t.call('POST', '/api/redirects', { site: 'main', from_path: '/go/', to: 'https://example.org/away', http_status: 302 });
    const away = respOf(await w.get('/go/'));
    expect([away.status, away.headers.get('location')]).toEqual([302, 'https://example.org/away']);
    expect(pageOf(await w.get('/nothing-here/')).built.status).toBe(404);
  });

  it('a stored target the browser would read as another host is never sent as Location', async () => {
    const w = await world();
    const site = w.t.one<{ site_key: number }>("SELECT site_key FROM site_catalog WHERE site_code = 'main'").site_key;
    // the table CHECK allows any '/*', so write rows the API would refuse
    for (const [from, to] of [['/pr/', '//evil.example/x'], ['/bs/', '/\\evil.example/x']]) {
      w.t.sql.prepare("INSERT INTO site_redirect (site_redirect_uuid, site_key, from_path, to_path_or_url, http_status, source_code, modified_by) VALUES (?, ?, ?, ?, 301, 'manual', 't')").run(crypto.randomUUID(), site, from, to);
      expect(pageOf(await w.get(from)).built.status, to).toBe(404);
    }
    expect((await w.t.call('POST', '/api/redirects', { site: 'main', from_path: '/bs2/', to: '/\\evil.example' })).status).toBe(422);
  });

  it('a collection prefix change redirects the old index and entries', async () => {
    const w = await world();
    await w.publish('entry', 'Hello', { slug: 'hello' });
    w.t.sql.prepare("UPDATE collection SET path_prefix = '/journal/', modified_by = 'config-apply' WHERE collection_code = 'blog'").run();
    expect(respOf(await w.get('/blog/hello/')).headers.get('location')).toBe('/journal/hello/');
    expect(respOf(await w.get('/blog/')).headers.get('location')).toBe('/journal/');
    expect(pageOf(await w.get('/journal/')).built.view.collections.blog!.entries).toHaveLength(1);
  });

  it('the 404 is themed, uncached, and sampled to Analytics Engine with the exact layout (never D1)', async () => {
    const w = await world();
    w.writes.length = 0;
    const o = pageOf(await w.get('/missing/page/?utm=1', 'main.localhost', { headers: { referer: 'https://search.example/q?x=1' } }));
    expect(o.built).toMatchObject({ status: 404, view: { kind: 'notfound', item: { title: 'Page not found' } } });
    expect(o.headers.get('cache-control')).toBe('private, no-store');
    expect(w.points).toEqual([{ indexes: ['notfound'], blobs: ['/missing/page/', 'main', 'search.example', '0'], doubles: [1] }]);
    expect(w.writes).toEqual([]);
    // the Spanish 404 speaks Spanish
    expect(pageOf(await w.get('/es/falta/')).built.view.item.title).toBe('Página no encontrada');
  });

  it('the sampler honours the rate, tags preview hosts as test data, caps long paths and a burst, and survives a failing binding', async () => {
    const w = await world({ NOTFOUND_SAMPLE_RATE: '0' });
    await w.get('/a/');
    expect(w.points).toEqual([]);
    const { sampleNotFound, NOTFOUND_MAX_PER_WINDOW, resetNotFoundWindow } = await import('./notfound.ts');
    resetNotFoundWindow();
    const ds = { writeDataPoint: (p: unknown) => void w.points.push(p as never) } as unknown as AnalyticsEngineDataset;
    const input = { path: `/${'x'.repeat(500)}`, siteCode: 'main', referer: 'not a url', isTest: true };
    expect(sampleNotFound(ds, 1, input, () => 0)).toBe(true);
    expect(w.points[0]).toEqual({ indexes: ['notfound'], blobs: [`/${'x'.repeat(199)}`, 'main', '', '1'], doubles: [1] });
    expect(sampleNotFound(ds, 0.5, input, () => 0.9)).toBe(false);
    let n = 0;
    for (let i = 0; i < NOTFOUND_MAX_PER_WINDOW + 20; i++) if (sampleNotFound(ds, 1, input, () => 0)) n++;
    expect(n).toBe(NOTFOUND_MAX_PER_WINDOW - 1);
    resetNotFoundWindow();
    expect(sampleNotFound({ writeDataPoint: () => { throw new Error('boom'); } } as unknown as AnalyticsEngineDataset, 1, input, () => 0)).toBe(false);
  });
});

describe('preview links', () => {
  it('a valid token shows the DRAFT with noindex and no caching; expired and revoked tokens do not', async () => {
    const w = await world();
    const live = await w.publish('page', 'Live title', { slug: 'p', data: { blocks: body('live body') } });
    await w.t.call('PATCH', `/api/content/${live.uuid}`, { row_version: live.row_version, data: { title: 'Draft title', blocks: body('draft body') } });
    const link = (await w.t.call('POST', `/api/content/${live.uuid}/preview-link`, {})).body;
    expect(link.url).toMatch(/\/preview\/.{40,}$/);
    const o = pageOf(await w.get(`/preview/${link.token}`, 'main.localhost', {}, { now: T0 }));
    expect(o.built.view.item.title).toBe('Draft title');
    expect(JSON.stringify(o.built.view.item.blocks)).toContain('draft body');
    expect(o.headers.get('x-robots-tag')).toBe('noindex');
    expect(o.headers.get('cache-control')).toBe('private, no-store');
    expect(o.headers.get('cache-tag')).toBeNull();
    expect(o.cache).toBe(false);
    expect(o.built.view.head.robots).toBe('noindex, nofollow');
    expect(o.built.view.chrome.banner).toMatch(/Preview/);
    // the public URL still shows the live version
    expect(pageOf(await w.get('/p/')).built.view.item.title).toBe('Live title');
    // a never-published item is shown from its in-place draft
    const fresh = await w.t.create('page', 'Never published', { slug: 'np' });
    const l2 = (await w.t.call('POST', `/api/content/${fresh.uuid}/preview-link`, {})).body;
    expect(pageOf(await w.get(`/preview/${l2.token}`, 'main.localhost', {}, { now: T0 })).built.view.item.title).toBe('Never published');
    expect(pageOf(await w.get('/np/')).built.status).toBe(404);
    // wrong token, too short, another site's host
    expect(pageOf(await w.get(`/preview/${'a'.repeat(43)}`, 'main.localhost', {}, { now: T0 })).built.status).toBe(404);
    expect(pageOf(await w.get('/preview/short', 'main.localhost', {}, { now: T0 })).built.status).toBe(404);
    expect(pageOf(await w.get(`/preview/${link.token}`, 'talent.localhost', {}, { now: T0 })).built.status).toBe(404);
    // expired (72 h)
    const late = new Date(T0.getTime() + 73 * 3_600_000);
    expect(pageOf(await w.get(`/preview/${link.token}`, 'main.localhost', {}, { now: late })).built.status).toBe(404);
    // revoked
    const rev = await w.t.call('DELETE', `/api/content/${live.uuid}/preview-link/${link.uuid}`);
    expect(rev.status).toBe(200);
    expect(pageOf(await w.get(`/preview/${link.token}`, 'main.localhost', {}, { now: T0 })).built.status).toBe(404);
    // the preview path (it holds the secret token) is never written to the 404 log
    expect(JSON.stringify(w.points)).not.toContain('preview');
  });
});

describe('cache tags', () => {
  it('every page type carries exactly its tags; the admin purge list is a subset of what the page carries', async () => {
    const w = await world();
    const snip = (await w.t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'S', blocks: [{ type: 'divider' }] })).body.snippet;
    const home = await w.publish('home', 'Home', { data: { blocks: [{ type: 'snippet', snippet_uuid: snip.uuid }] } });
    const page = await w.publish('page', 'About', { slug: 'about', parent_uuid: home.uuid, data: { blocks: [{ type: 'collection_list', collection: 'blog', limit: 3 }] } });
    const entry = await w.publish('entry', 'Post', { slug: 'post' });
    const base = ['site:main', 'locale:en', 'menu:header', 'menu:footer', 'settings'];
    expect(tagsOf(await w.get('/'))).toEqual([...base, `item:${home.uuid}`, 'kind:home', `snippet:${snip.uuid}`]);
    expect(tagsOf(await w.get('/about/'))).toEqual([...base, `item:${page.uuid}`, 'kind:page', 'collection:blog']);
    expect(tagsOf(await w.get('/blog/post/'))).toEqual([...base, `item:${entry.uuid}`, 'kind:entry', 'collection:blog']);
    expect(tagsOf(await w.get('/blog/'))).toEqual([...base, 'kind:entry', 'collection:blog']);
    expect(tagsOf(await w.get('/blog/feed.xml'))).toEqual(['site:main', 'locale:en', 'kind:entry', 'settings', 'collection:blog']);
    const sm = tagsOf(await w.get('/sitemap.xml'));
    expect(sm).toEqual(expect.arrayContaining(['site:main', 'kind:page', 'kind:entry', 'collection:blog', 'collection:presentations']));
    // edge-cache headers: long s-maxage from publish.cache_ttl_seconds, short browser max-age
    const h = pageOf(await w.get('/about/')).headers;
    expect(h.get('cache-control')).toBe('public, max-age=60, s-maxage=86400');
    const short = await world({ CACHE_TTL_SECONDS: '600' });
    await short.publish('page', 'X', { slug: 'x' });
    expect(pageOf(await short.get('/x/')).headers.get('cache-control')).toBe('public, max-age=60, s-maxage=600');
    // cross-check against the purge jobs publish queued: every tag it clears is carried by the page it affects
    const jobs = w.t.q<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key').map((j) => JSON.parse(j.cache_tags_json) as string[]);
    const carried = new Set([...tagsOf(await w.get('/')), ...tagsOf(await w.get('/about/')), ...tagsOf(await w.get('/blog/post/')), ...tagsOf(await w.get('/blog/'))]);
    for (const tag of jobs.flat()) if (!/^item:/.test(tag)) expect(carried.has(tag), tag).toBe(true);
    for (const t of [home, page, entry]) expect(jobs.flat()).toContain(`item:${t.uuid}`);
  });

  it('snippet and menu edits purge tags that pages carry (snippet:<uuid>, menu:<code>); a translated snippet carries both uuids', async () => {
    const w = await world();
    const en = (await w.t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA', blocks: [{ type: 'divider' }] })).body.snippet;
    const es = (await w.t.call('POST', '/api/snippets', { site: 'main', locale: 'es', display: 'CTA es', translation_uuid: en.translation_uuid, blocks: [{ type: 'rich_text', html: '<p>Hola</p>' }] })).body.snippet;
    const home = await w.publish('home', 'Home', { data: { blocks: [{ type: 'snippet', snippet_uuid: en.uuid }] } });
    const homeEs = (await w.t.call('POST', `/api/content/${home.uuid}/translations`, { locale: 'es' })).body.item;
    await w.t.publish(homeEs);
    const tags = tagsOf(await w.get('/es/'));
    expect(tags).toEqual(expect.arrayContaining([`snippet:${es.uuid}`, 'locale:es']));
    expect(pageOf(await w.get('/es/')).built.view.snippets[es.uuid]).toEqual([{ type: 'rich_text', html: '<p>Hola</p>' }]);
    await w.t.call('PATCH', `/api/snippets/${es.uuid}`, { row_version: es.row_version, blocks: [{ type: 'divider' }] });
    const purged = JSON.parse(w.t.q<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key DESC LIMIT 1')[0]!.cache_tags_json) as string[];
    expect(purged).toEqual([`snippet:${es.uuid}`]);
    expect(tagsOf(await w.get('/es/'))).toContain(purged[0]);
  });
});

describe('SEO, sitemap, robots, feeds', () => {
  it('head data: title pattern, description, canonical, Open Graph, Twitter, JSON-LD types', async () => {
    const w = await world();
    w.launch();
    w.t.sql.prepare("UPDATE site_setting SET value_json = '\"%s | Demo\"' WHERE setting_code = 'seo_title_pattern'").run();
    const post = await w.publish('entry', 'First post', { slug: 'first', data: { summary: 'A short summary of the post.', seo_description: '' } });
    const h = pageOf(await w.get('/blog/first/')).built.view.head;
    expect(h).toMatchObject({ title: 'First post | Demo', description: 'A short summary of the post.', canonical: 'http://main.localhost/blog/first/', robots: '' });
    expect(h.og).toMatchObject({ 'og:title': 'First post | Demo', 'og:type': 'article', 'og:url': 'http://main.localhost/blog/first/' });
    expect(h.twitter['twitter:card']).toBe('summary');
    const ld = JSON.parse(h.jsonld);
    expect(ld).toMatchObject({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: 'First post', url: 'http://main.localhost/blog/first/' });
    expect(ld.datePublished).toBe((await w.t.get(post.uuid)).published_at);
    const pub = await w.publish('entry', 'A paper', { collection: 'publications', data: { fields: { doi: '10.1000/xyz', venue: 'Journal' } } });
    expect(JSON.parse(pageOf(await w.get('/publications/a-paper/')).built.view.head.jsonld)).toMatchObject({ '@type': 'ScholarlyArticle', sameAs: 'https://doi.org/10.1000/xyz', isPartOf: { name: 'Journal' } });
    await w.publish('entry', 'A talk', { collection: 'presentations', data: { fields: { event_date: '2999-01-02', location: 'Austin' } } });
    expect(JSON.parse(pageOf(await w.get('/presentations/a-talk/')).built.view.head.jsonld)).toMatchObject({ '@type': 'Event', startDate: '2999-01-02', location: { name: 'Austin' } });
    await w.publish('page', 'Plain', { slug: 'plain' });
    expect(JSON.parse(pageOf(await w.get('/plain/')).built.view.head.jsonld)['@type']).toBe('WebPage');
    expect(pub.path).toBe('/publications/a-paper/');
    // a noindex item says so in the page and the header
    const hid = await w.publish('page', 'Hidden', { slug: 'hidden' });
    await w.t.call('PATCH', `/api/content/${hid.uuid}`, { row_version: hid.row_version, data: { is_noindex: true } });
    await w.t.publish(await w.t.get(hid.uuid));
    const o = pageOf(await w.get('/hidden/'));
    expect(o.built.view.head.robots).toBe('noindex, nofollow');
    expect(o.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('hreflang links every published translation plus x-default; sitemap lists all locales with alternates and skips noindex', async () => {
    const w = await world();
    const home = await w.publish('home', 'Home');
    const about = await w.publish('page', 'About', { slug: 'about', parent_uuid: home.uuid });
    const homeEs = (await w.t.call('POST', `/api/content/${home.uuid}/translations`, { locale: 'es' })).body.item;
    const aboutEs = (await w.t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'es' })).body.item;
    await w.t.publish(homeEs);
    await w.t.publish(await w.t.get(aboutEs.uuid));
    const hd = pageOf(await w.get('/about/')).built.view.head;
    expect(hd.hreflang).toEqual([
      { hreflang: 'en', href: 'http://main.localhost/about/' },
      { hreflang: 'es', href: 'http://main.localhost/es/about/' },
      { hreflang: 'x-default', href: 'http://main.localhost/about/' },
    ]);
    const hid = await w.publish('page', 'Noidx', { slug: 'noidx' });
    await w.t.call('PATCH', `/api/content/${hid.uuid}`, { row_version: hid.row_version, data: { is_noindex: true } });
    await w.t.publish(await w.t.get(hid.uuid));
    await w.t.create('page', 'Draft only', { slug: 'draft-only' });
    const r = respOf(await w.get('/sitemap.xml'));
    expect(r.headers.get('content-type')).toContain('application/xml');
    const xml = await r.text();
    expect(xmlElements(xml)).toContain('urlset');
    expect(xml).toContain('<loc>http://main.localhost/es/about/</loc>');
    expect(xml).toContain('<loc>http://main.localhost/about/</loc>');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="es" href="http://main.localhost/es/about/"/>');
    expect(xml).toContain('hreflang="x-default" href="http://main.localhost/about/"');
    expect(xml).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}T/);
    // Past one file's worth of URLs: /sitemap.xml becomes an index of paged files; alternates still cross pages.
    const paged = { sitemapPageSize: 2 };
    const idx = await respOf(await w.get('/sitemap.xml', 'main.localhost', {}, paged)).text();
    expect(xmlElements(idx)).toContain('sitemapindex');
    expect(idx).toContain('<loc>http://main.localhost/sitemap-1.xml</loc>');
    expect(idx).toContain('<loc>http://main.localhost/sitemap-2.xml</loc>');
    expect(idx).not.toContain('sitemap-3.xml');
    const p1 = await respOf(await w.get('/sitemap-1.xml', 'main.localhost', {}, paged)).text();
    const p2 = await respOf(await w.get('/sitemap-2.xml', 'main.localhost', {}, paged)).text();
    expect((p1.match(/<url>/g) ?? []).length + (p2.match(/<url>/g) ?? []).length).toBe((xml.match(/<url>/g) ?? []).length);
    expect(p1 + p2).toContain('hreflang="es" href="http://main.localhost/es/about/"');
    expect(pageOf(await w.get('/sitemap-3.xml', 'main.localhost', {}, paged)).built.status).toBe(404);
    expect(xmlElements(await respOf(await w.get('/sitemap-index.xml')).text())).toContain('sitemapindex');
    expect(xml).not.toContain('noidx');
    expect(xml).not.toContain('draft-only');
  });

  it('robots.txt disallows everything until launched (and always on preview hosts), and sends noindex everywhere', async () => {
    const w = await world();
    await w.publish('home', 'Home');
    const closed = await respOf(await w.get('/robots.txt')).text();
    expect(lines(closed)).toEqual(['User-agent: *', 'Disallow: /', '']);
    expect(pageOf(await w.get('/')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(respOf(await w.get('/sitemap.xml')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    w.launch();
    const open = await respOf(await w.get('/robots.txt')).text();
    expect(open).toContain('Allow: /');
    expect(open).toContain('Sitemap: http://main.localhost/sitemap.xml');
    expect(open).not.toMatch(/^Disallow: \/$/m);
    expect(pageOf(await w.get('/')).headers.get('x-robots-tag')).toBeNull();
  });

  it('feeds: RSS, Atom and JSON Feed per collection, per tag and per locale parse back and list the entries', async () => {
    const w = await world();
    const tag = (await w.t.call('POST', '/api/tags', { site: 'main', locale: 'en', collection: 'blog', display: 'News', slug: 'news' })).body.tag;
    const a = await w.publish('entry', 'Entry <one> & co', { slug: 'one', data: { summary: 'Sum one', blocks: body('Hello <world>'), tag_uuids: [tag.uuid] } });
    await w.publish('entry', 'Entry two', { slug: 'two', data: { summary: 'Sum two' } });
    const rss = respOf(await w.get('/blog/feed.xml'));
    expect(rss.headers.get('content-type')).toContain('application/rss+xml');
    const rssXml = await rss.text();
    expect(xmlElements(rssXml).filter((e) => e === 'item')).toHaveLength(2);
    expect(rssXml).toContain('<rss');
    expect(rssXml).toContain('http://main.localhost/blog/one/');
    const atom = await respOf(await w.get('/blog/atom.xml')).text();
    expect(xmlElements(atom).filter((e) => e === 'entry')).toHaveLength(2);
    expect(atom).toContain('<feed');
    const jsonRes = respOf(await w.get('/blog/feed.json'));
    expect(jsonRes.headers.get('content-type')).toContain('application/feed+json');
    const j = JSON.parse(await jsonRes.text());
    expect(j.version).toMatch(/jsonfeed\.org\/version/);
    expect(j.items).toHaveLength(2);
    expect(j.items.map((i: { url: string }) => i.url).sort()).toEqual(['http://main.localhost/blog/one/', 'http://main.localhost/blog/two/']);
    // per tag
    const tagFeed = JSON.parse(await respOf(await w.get('/blog/tag/news/feed.json')).text());
    expect(tagFeed.items.map((i: { title: string }) => i.title)).toEqual(['Entry <one> & co']);
    expect(pageOf(await w.get('/blog/tag/news/')).built.view.collections.blog!.entries.map((e) => e.title)).toEqual(['Entry <one> & co']);
    expect(pageOf(await w.get('/blog/tag/nope/')).built.status).toBe(404);
    // collections without feed=true have none; the site-wide feed lists feed collections
    expect(pageOf(await w.get('/portfolio/feed.xml')).built.status).toBe(404);
    const all = JSON.parse(await respOf(await w.get('/feed.json')).text());
    expect(all.items).toHaveLength(2);
    // per locale
    const aEs = (await w.t.call('POST', `/api/content/${a.uuid}/translations`, { locale: 'es' })).body.item;
    await w.t.publish(aEs);
    const es = JSON.parse(await respOf(await w.get('/es/blog/feed.json')).text());
    expect(es.items.map((i: { url: string }) => i.url)).toEqual(['http://main.localhost/es/blog/one/']);
    expect(es.language ?? 'es').toBe('es');
  });
});

describe('search', () => {
  it('finds published items of this site and locale only, with escaped highlighted snippets', async () => {
    const w = await world({ SEARCH: fakeRateLimit(100) });
    await w.publish('page', 'Zebra care', { slug: 'zebra', data: { blocks: body('Feeding the <b>zebra</b> daily & kindly') } });
    await w.t.create('page', 'Zebra draft', { slug: 'zebra-draft', data: { blocks: body('zebra secret') } });
    await w.t.call('POST', '/api/content', { site: 'talent', locale: 'en', kind: 'page', title: 'Zebra talent' });
    const o = respOf(await w.get('/api/search?q=zebra'));
    expect(o.headers.get('cache-control')).toBe('private, no-store');
    const j = (await o.json()) as { ok: boolean; results: { title: string; path: string; excerpt: string }[] };
    expect(j.results.map((r) => r.path)).toEqual(['/zebra/']);
    expect(j.results[0]!.excerpt).toContain('<mark>zebra</mark>');
    expect(j.results[0]!.excerpt).toContain('&amp;');
    expect(j.results[0]!.excerpt).not.toContain('<b>');
    // other site / other locale see nothing
    expect(((await respOf(await w.get('/api/search?q=zebra', 'talent.localhost')).json()) as { results: unknown[] }).results).toEqual([]);
    expect(((await respOf(await w.get('/api/search?q=zebra&locale=es')).json()) as { results: unknown[] }).results).toEqual([]);
    // prefix match, FTS syntax is neutralised, empty and too-long queries
    expect(((await respOf(await w.get('/api/search?q=zebr')).json()) as { results: unknown[] }).results).toHaveLength(1);
    expect(respOf(await w.get(`/api/search?q=${encodeURIComponent('"zebra" OR (x')}`)).status).toBe(200);
    expect(((await respOf(await w.get('/api/search?q=')).json()) as { results: unknown[] }).results).toEqual([]);
    const long = respOf(await w.get(`/api/search?q=${'a'.repeat(101)}`));
    expect(long.status).toBe(422);
  });

  it('is rate limited per hashed IP (the limiter never sees the address), refuses without a salt, and the page renders hits', async () => {
    const w = await world();
    await w.publish('page', 'Zebra care', { slug: 'zebra' });
    const ip = { headers: { 'cf-connecting-ip': '203.0.113.9' } };
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push(respOf(await w.get('/api/search?q=zebra', 'main.localhost', ip)).status);
    expect(codes).toEqual([200, 200, 200, 200, 429, 429]);
    const keys = (w.env.SEARCH as unknown as { calls: string[] }).calls;
    expect(keys.every((k) => /^search:[0-9a-f]{32}$/.test(k))).toBe(true);
    expect(keys.join()).not.toContain('203.0.113.9');
    const page = await world();
    await page.publish('page', 'Zebra care', { slug: 'zebra' });
    const o = pageOf(await page.get('/search?q=zebra'));
    expect(o.built.view.search).toMatchObject({ q: 'zebra', searched: true, hits: [{ path: '/zebra/' }] });
    expect(o.headers.get('cache-control')).toBe('private, no-store');
    expect(pageOf(await page.get('/search')).built.view.search).toMatchObject({ searched: false });
    const bare = await world({ RATE_SALT: undefined });
    expect(respOf(await bare.get('/api/search?q=x')).status).toBe(503);
  });
});

describe('security headers and code injection', () => {
  it('every response carries the security headers; the CSP lists the media host and the allow-listed script origins only', async () => {
    const w = await world();
    const set = (code: string, value: unknown) => w.t.sql.prepare('UPDATE site_setting SET value_json = ? WHERE setting_code = ? AND site_key = (SELECT site_key FROM site_catalog WHERE site_code = ?)').run(JSON.stringify(value), code, 'main');
    // the allow-list shrinks after scripts were saved: drop the save-time triggers to build that state, the render must re-check
    w.t.sql.prepare('DROP TRIGGER site_setting_scripts_update').run();
    set('code_injection_script_origins', ['https://cdn.allowed.example']);
    set('header_scripts', ['https://cdn.allowed.example/a.js', 'https://evil.example/x.js', 'http://cdn.allowed.example/b.js', 'https://cdn.allowed.example.evil.example/c.js']);
    set('footer_scripts', ['https://cdn.allowed.example/footer.js', 'https://evil.example/f.js']);
    await w.publish('home', 'Home');
    const o = pageOf(await w.get('/'));
    expect(o.built.view.chrome.headScripts).toEqual(['https://cdn.allowed.example/a.js']);
    expect(o.built.view.chrome.footScripts).toEqual(['https://cdn.allowed.example/footer.js']);
    const csp = o.headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self' https://cdn.allowed.example");
    expect(csp).not.toContain('evil.example');
    expect(csp).toContain('img-src \'self\' data: https://media.example.test');
    expect(csp).toContain("frame-src 'none'");
    expect(csp.match(/script-src[^;]*/)![0]).not.toContain('unsafe');
    expect(csp).not.toContain('challenges.cloudflare.com');
    for (const o2 of [o.headers, respOf(await w.get('/robots.txt')).headers, respOf(await w.get('/health')).headers, respOf(await w.get('/blog/feed.xml')).headers]) {
      expect(o2.get('x-content-type-options')).toBe('nosniff');
      expect(o2.get('strict-transport-security')).toContain('max-age');
      expect(o2.get('referrer-policy')).toBeTruthy();
    }
    expect(respOf(await w.get('/robots.txt')).headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  });
});

describe('collection prefix change purges', () => {
  it('queues collection:<code> and site:<code> so cached pages with the old paths are cleared', async () => {
    const w = await world();
    w.t.sql.prepare("UPDATE collection SET path_prefix = '/journal/', modified_by = 'config-apply' WHERE collection_code = 'blog'").run();
    const jobs = w.t.q<{ cache_tags_json: string; created_by: string }>('SELECT cache_tags_json, created_by FROM purge_job');
    expect(jobs.map((j) => JSON.parse(j.cache_tags_json))).toEqual([['collection:blog', 'site:main']]);
    expect(jobs[0]!.created_by).toBe('config-apply');
  });
});

describe('local demo media', () => {
  const KEY = '019a0000-0000-7000-8000-0000000000aa/v1/640.webp';
  it('media URLs: the R2 domain in production, /media on the site when MEDIA_HOST is unset or *.localhost', () => {
    expect(mediaBase('media.example.com')).toBe('https://media.example.com');
    expect(mediaBase('media.localhost')).toBe('/media');
    expect(mediaBase(undefined)).toBe('/media');
  });

  it('local mode serves images from R2 read-only with long cache headers; bad keys and other types are 404', async () => {
    const bucket = memoryBucket();
    await bucket.put(KEY, 'webp-bytes', { httpMetadata: { contentType: 'image/webp' } });
    await bucket.put('019a0000-0000-7000-8000-0000000000aa/v1/file.pdf', 'pdf', { httpMetadata: { contentType: 'application/pdf' } });
    const w = await world({ MEDIA_HOST: 'media.localhost', MEDIA: bucket as unknown as R2Bucket });
    const ok = respOf(await w.get(`/media/${KEY}`));
    expect([ok.status, ok.headers.get('content-type'), ok.headers.get('cache-control')]).toEqual([200, 'image/webp', 'public, max-age=31536000, immutable']);
    expect(await ok.text()).toBe('webp-bytes');
    for (const bad of ['/media/019a0000-0000-7000-8000-0000000000aa/v1/file.pdf', '/media/not-a-key.webp', `/media/${KEY.replace('640', '999')}`]) expect(respOf(await w.get(bad)).status, bad).toBe(404);
    expect(respOf(await w.get(`/media/${KEY}`, 'main.localhost', { method: 'POST' })).status).toBe(405);
  });

  it('production (a real MEDIA_HOST) never serves /media from the site', async () => {
    const bucket = memoryBucket();
    await bucket.put(KEY, 'webp-bytes', { httpMetadata: { contentType: 'image/webp' } });
    const w = await world({ MEDIA: bucket as unknown as R2Bucket });
    expect(pageOf(await w.get(`/media/${KEY}`)).built.status).toBe(404);
  });
});
