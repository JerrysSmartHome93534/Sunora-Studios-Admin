import { describe, expect, it } from 'vitest';
import { applySql, makeDb } from '../test-d1.ts';
import { addItem, collectionOf, fresh, rowVersion, seedFile, siteKey } from './helpers.ts';

const seed = seedFile('0000_site_catalog.sql');
/** The site part of the generated seed (the collection upserts need migration 0012). */
const siteSeed = seed.slice(0, seed.indexOf('-- Collections'));

describe('0012 collections: existing rows', () => {
  it('moves post, portfolio_piece and event rows into collections with menu field names', () => {
    const { sql, migrateRest } = makeDb('0012');
    applySql(sql, siteSeed);
    const main = siteKey(sql, 'main');
    const ins = sql.prepare(`INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, slug, path, title, fields_json, draft_json, status_code, published_at_utc)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'T', ?, ?, ?, ?)`);
    const u = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    ins.run(u(1), main, 'en', u(1), 'post', 'hi', '/blog/hi/', '{"cover_media":"m1","cover_credit":"Ann"}', '{"title":"T2","fields":{"cover_media":"m2"}}', 'published', '2026-11-01T00:00:00.000Z');
    ins.run(u(2), main, 'es', u(1), 'post', 'hola', '/es/blog/hola/', '{}', null, 'draft', null);
    ins.run(u(3), main, 'en', u(3), 'portfolio_piece', 'reel', '/portfolio/reel/', '{"client":"Co","year":2025,"project_url":"https://x.example"}', null, 'draft', null);
    ins.run(u(4), siteKey(sql, 'talent'), 'en', u(4), 'event', 'gig', '/events/gig/', '{"starts_at":"2026-12-01T18:00:00Z","all_day":false,"address":"Hall 1","ticket_url":"https://t.example"}', null, 'draft', null);
    sql.prepare("INSERT INTO tag (tag_uuid, site_key, locale_code, slug, display) VALUES (?, ?, 'en', 'news', 'News')").run(u(9), main);
    sql.exec(`INSERT INTO content_tag (content_item_key, tag_key) SELECT content_item_key, (SELECT tag_key FROM tag) FROM content_item WHERE content_item_uuid = '${u(1)}'`);
    migrateRest();

    const rows = sql.prepare('SELECT i.content_item_uuid AS uuid, i.content_kind_code AS kind, c.collection_code AS col, i.path, i.fields_json, i.draft_json FROM content_item i JOIN collection c USING (collection_key) ORDER BY i.content_item_key').all();
    expect(rows.map((r) => [r.kind, r.col, r.path])).toEqual([
      ['entry', 'blog', '/blog/hi/'],
      ['entry', 'blog', '/es/blog/hola/'],
      ['entry', 'portfolio', '/portfolio/reel/'],
      ['entry', 'events', '/events/gig/'],
    ]);
    expect(JSON.parse(rows[0]!.fields_json as string)).toEqual({ cover_image: 'm1' });
    expect(JSON.parse(rows[0]!.draft_json as string)).toEqual({ title: 'T2', fields: { cover_image: 'm2' } });
    expect(JSON.parse(rows[2]!.fields_json as string)).toEqual({ client: 'Co', year: 2025, external_url: 'https://x.example' });
    expect(JSON.parse(rows[3]!.fields_json as string)).toEqual({ event_date: '2026-12-01', location: 'Hall 1', external_url: 'https://t.example' });
    expect(sql.prepare('SELECT c.collection_code AS col FROM tag t JOIN collection c USING (collection_key)').get()).toEqual({ col: 'blog' });
    expect(sql.prepare('SELECT count(*) AS n FROM content_tag').get()).toEqual({ n: 1 });
    expect(sql.prepare("SELECT content_kind_code AS k FROM content_kind_catalog ORDER BY sort_order").all().map((r) => r.k)).toEqual(['home', 'page', 'landing', 'entry']);
    // The revision log keeps the move.
    expect(sql.prepare(`SELECT json_extract(snapshot_json, '$.kind') AS k FROM content_item_log ORDER BY content_item_log_key DESC LIMIT 1`).get()).toEqual({ k: 'entry' });

    // The config seed then adopts the legacy collections by code (no duplicate, no site move).
    applySql(sql, seed);
    expect(sql.prepare("SELECT count(*) AS n FROM collection WHERE collection_code = 'blog'").get()).toEqual({ n: 1 });
    expect(sql.prepare("SELECT fields_json FROM collection WHERE collection_code = 'portfolio'").get()).toEqual({ fields_json: '["cover_image","client","role","year","external_url"]' });
  });
});

describe('0012 collections: rules', () => {
  it('an entry needs a collection on its own site and the prefix path; other kinds have none', () => {
    const { sql } = fresh();
    const blog = collectionOf(sql, 'blog');
    expect(() => addItem(sql, { kind: 'entry', slug: 'x', path: '/blog/x/' })).toThrow('entry_needs_collection');
    expect(() => sql.prepare(`INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, slug, path)
      VALUES ('019a0000-0000-7000-8000-0000000000a1', ?, 'en', '019a0000-0000-7000-8000-0000000000a1', 'page', ?, 'x', '/x/')`).run(siteKey(sql, 'main'), blog.collection_key)).toThrow('collection_entries_only');
    expect(() => addItem(sql, { collection: 'blog', slug: 'x', path: '/news/x/' })).toThrow('entry_path_mismatch');
    expect(() => addItem(sql, { collection: 'projects', slug: 'x', path: '/projects/x/' })).toThrow('collection_other_site');
    const ok = addItem(sql, { collection: 'blog', slug: 'x' });
    expect(sql.prepare('SELECT path FROM content_item WHERE content_item_key = ?').get(ok.key)).toEqual({ path: '/blog/x/' });
    expect(addItem(sql, { collection: 'blog', slug: 'y', locale: 'es' })).toBeTruthy();
    // A translation stays in its group's collection.
    expect(() => addItem(sql, { collection: 'portfolio', slug: 'x', locale: 'es', translation: ok.uuid })).toThrow('translation_group_mismatch');
    expect(() => sql.prepare('UPDATE content_item SET slug = ?, row_version = ? WHERE content_item_key = ?').run('z', rowVersion(sql, ok.key), ok.key)).toThrow('entry_path_mismatch');
  });

  it('collection fields come from the menu; one prefix per site; a site move is refused once entries exist', () => {
    const { sql } = fresh();
    expect(() => sql.exec("UPDATE collection SET fields_json = '[\"isbn\"]', row_version = 1 WHERE collection_code = 'blog'")).toThrow('unknown_collection_field');
    expect(() => sql.exec("UPDATE collection SET path_prefix = '/portfolio/', row_version = 1 WHERE collection_code = 'blog'")).toThrow(/UNIQUE/);
    expect(() => sql.exec("UPDATE collection SET path_prefix = '/Blog/', row_version = 1 WHERE collection_code = 'blog'")).toThrow(/CHECK/);
    addItem(sql, { collection: 'blog', slug: 'x' });
    expect(() => sql.exec(`UPDATE collection SET site_key = ${siteKey(sql, 'talent')}, row_version = 1 WHERE collection_code = 'blog'`)).toThrow('collection_has_entries');
    expect(() => sql.exec('DELETE FROM collection')).toThrow('no_hard_delete');
  });

  it('a prefix change moves every entry, 301s the published ones and the index page in each locale', () => {
    const { sql } = fresh();
    const pub = addItem(sql, { collection: 'blog', slug: 'live', status: 'published' });
    const es = addItem(sql, { collection: 'blog', slug: 'vivo', locale: 'es', status: 'published' });
    const draft = addItem(sql, { collection: 'blog', slug: 'draft' });
    sql.exec("UPDATE collection SET path_prefix = '/news/', modified_by = 'config-apply', row_version = 1 WHERE collection_code = 'blog'");
    const path = (k: number) => (sql.prepare('SELECT path FROM content_item WHERE content_item_key = ?').get(k) as { path: string }).path;
    expect([path(pub.key), path(es.key), path(draft.key)]).toEqual(['/news/live/', '/es/news/vivo/', '/news/draft/']);
    expect(sql.prepare('SELECT from_path, to_path_or_url AS "to", http_status FROM site_redirect WHERE deleted_at_utc IS NULL ORDER BY from_path').all()).toEqual([
      { from_path: '/blog/', to: '/news/', http_status: 301 },
      { from_path: '/blog/live/', to: '/news/live/', http_status: 301 },
      { from_path: '/es/blog/', to: '/es/news/', http_status: 301 },
      { from_path: '/es/blog/vivo/', to: '/es/news/vivo/', http_status: 301 },
    ]);
    // Back again: the redirects away from the restored paths are retired, the new ones point the other way.
    sql.exec("UPDATE collection SET path_prefix = '/blog/', row_version = 2 WHERE collection_code = 'blog'");
    expect(path(pub.key)).toBe('/blog/live/');
    expect(sql.prepare("SELECT to_path_or_url AS t FROM site_redirect WHERE from_path = '/news/' AND deleted_at_utc IS NULL").get()).toEqual({ t: '/blog/' });
    expect(sql.prepare("SELECT count(*) AS n FROM site_redirect WHERE from_path = '/blog/' AND deleted_at_utc IS NULL").get()).toEqual({ n: 0 });
  });

  it('tags belong to one collection; an item takes only its own collection tags', () => {
    const { sql } = fresh();
    const main = siteKey(sql, 'main');
    expect(() => sql.prepare("INSERT INTO tag (tag_uuid, site_key, locale_code, slug, display) VALUES ('019a0000-0000-7000-8000-0000000000t1', ?, 'en', 'a', 'A')").run(main)).toThrow('tag_needs_collection');
    const blog = collectionOf(sql, 'blog').collection_key;
    const port = collectionOf(sql, 'portfolio').collection_key;
    const tag = (n: string, col: number) => Number(sql.prepare("INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display) VALUES (?, ?, ?, 'en', 'same', 'Same')").run(`019a0000-0000-7000-8000-0000000000${n}`, main, col).lastInsertRowid);
    const tb = tag('t2', blog);
    const tp = tag('t3', port); // the same slug in another collection is fine
    expect(() => tag('t4', blog)).toThrow(/UNIQUE/);
    expect(() => sql.prepare("INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display) VALUES ('019a0000-0000-7000-8000-0000000000t5', ?, ?, 'en', 'b', 'B')").run(siteKey(sql, 'talent'), blog)).toThrow('collection_other_site');
    const e = addItem(sql, { collection: 'blog', slug: 'x' });
    sql.prepare('INSERT INTO content_tag (content_item_key, tag_key) VALUES (?, ?)').run(e.key, tb);
    expect(() => sql.prepare('INSERT INTO content_tag (content_item_key, tag_key) VALUES (?, ?)').run(e.key, tp)).toThrow('tag_other_collection');
    const page = addItem(sql);
    expect(() => sql.prepare('INSERT INTO content_tag (content_item_key, tag_key) VALUES (?, ?)').run(page.key, tb)).toThrow('tag_other_collection');
  });

  it('the config upsert writes nothing when the config did not change', () => {
    const { sql } = fresh();
    applySql(sql, seed);
    applySql(sql, seed);
    expect(sql.prepare('SELECT max(row_version) AS v, count(*) AS n FROM collection').get()).toEqual({ v: 1, n: 6 });
  });
});
