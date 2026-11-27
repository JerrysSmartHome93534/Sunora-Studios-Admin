import { describe, expect, it } from 'vitest';
import { makeDb } from '../test-d1.ts';
import { addItem, fresh, rowVersion, siteKey } from './helpers.ts';

const names = (sql: ReturnType<typeof makeDb>['sql'], type: string) =>
  (sql.prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name').all(type) as { name: string }[]).map((r) => r.name);

describe('migrations', () => {
  it('apply on a fresh database with D1 pragmas and the baseline tables', () => {
    const { sql } = makeDb();
    expect(sql.prepare('PRAGMA recursive_triggers').get()).toEqual({ recursive_triggers: 0 });
    expect(sql.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    const tables = names(sql, 'table');
    for (const t of [
      'settings', 'meta', 'audit_log', 'site_catalog', 'site_locale', 'site_setting', 'site_redirect', 'release', 'job_run', 'purge_job',
      'analytics_daily', 'analytics_daily_dev', 'visit_daily_dim', 'visit_daily_vitals', 'visit_daily_path_vitals',
      'messages', 'signups', 'form_limits',
      'contact', 'contact_identity', 'contact_consent_log', 'contact_suppression', 'contact_touch_log', 'contact_match_queue', 'contact_import_staging',
      'content_kind_catalog', 'collection', 'content_item', 'content_item_log', 'board_cards', 'snippet', 'snippet_usage', 'tag', 'content_tag', 'author',
      'content_author', 'menu', 'menu_item', 'preview_token', 'form_definition', 'media', 'media_version', 'media_usage', 'search_index',
      'mcp_tool_call', 'table_count_snapshot', 'email_outbox', 'passkey_credential', 'passkey_invite',
    ]) expect(tables).toContain(t);
    expect(names(sql, 'view')).toEqual(['analytics_sites']);
    expect(sql.prepare('SELECT content_kind_code FROM content_kind_catalog ORDER BY sort_order').all().map((r) => r.content_kind_code))
      .toEqual(['home', 'page', 'landing', 'entry']);
  });

  it('every table with row_version has the version trigger and refuses DELETE; every log is append-only', () => {
    const { sql } = makeDb();
    const triggers = names(sql, 'trigger');
    // editable = carries row_version and modified_at_utc (content_item_log keeps a row_version copy but is a log)
    const cols = (t: string) => (sql.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name);
    const versioned = names(sql, 'table').filter((t) => cols(t).includes('row_version') && cols(t).includes('modified_at_utc'));
    expect(versioned.length).toBeGreaterThanOrEqual(14);
    for (const t of versioned) expect(triggers, t).toEqual(expect.arrayContaining([`${t}_row_version`, `${t}_no_delete`]));
    for (const t of ['audit_log', 'content_item_log', 'contact_consent_log', 'contact_touch_log', 'mcp_tool_call', 'release'])
      expect(triggers, t).toEqual(expect.arrayContaining([`${t}_no_update`, `${t}_no_delete`]));
    // only one plain AFTER UPDATE trigger per table, or the row_version bump would fire the others twice
    const plainAfter = (sql.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { tbl_name: string; sql: string }[])
      .filter((t) => /AFTER UPDATE ON/i.test(t.sql));
    const perTable = new Map<string, number>();
    for (const t of plainAfter) perTable.set(t.tbl_name, (perTable.get(t.tbl_name) ?? 0) + 1);
    for (const [t, n] of perTable) expect(n, t).toBe(1);
  });
});

describe('row_version', () => {
  it('a write with the version read succeeds and bumps; a stale write aborts with stale_row_version', () => {
    const { sql } = fresh();
    const { key } = addItem(sql);
    const before = sql.prepare('SELECT modified_at_utc FROM content_item WHERE content_item_key = ?').get(key) as { modified_at_utc: string };
    sql.prepare("UPDATE content_item SET title = 'A', row_version = ? WHERE content_item_key = ?").run(1, key);
    expect(rowVersion(sql, key)).toBe(2);
    expect(() => sql.prepare("UPDATE content_item SET title = 'B', row_version = ? WHERE content_item_key = ?").run(1, key)).toThrow('stale_row_version');
    expect(sql.prepare('SELECT title, modified_at_utc >= ? AS later FROM content_item WHERE content_item_key = ?').get(before.modified_at_utc, key)).toEqual({ title: 'A', later: 1 });
    // each accepted save is one revision with a full snapshot
    const log = sql.prepare('SELECT action_code, row_version, snapshot_json ->> \'$.title\' AS title FROM content_item_log WHERE content_item_key = ? ORDER BY 1 DESC').all(key);
    expect(log).toEqual([{ action_code: 'update', row_version: 2, title: 'A' }, { action_code: 'insert', row_version: 1, title: 'T' }]);
  });

  it('works for a non-content table too (contact)', () => {
    const { sql } = fresh();
    sql.exec("INSERT INTO contact (contact_uuid) VALUES ('019a0000-0000-7000-8000-00000000c001')");
    sql.exec("UPDATE contact SET notes = 'x', row_version = 1");
    expect(() => sql.exec("UPDATE contact SET notes = 'y', row_version = 1")).toThrow('stale_row_version');
  });
});

describe('no hard delete, append-only logs', () => {
  it('DELETE on an editable table aborts', () => {
    const { sql } = fresh();
    const { key } = addItem(sql);
    expect(() => sql.prepare('DELETE FROM content_item WHERE content_item_key = ?').run(key)).toThrow('no_hard_delete');
    expect(() => sql.exec('DELETE FROM site_setting')).toThrow('no_hard_delete');
  });

  it('UPDATE and DELETE on logs abort', () => {
    const { sql } = fresh();
    addItem(sql);
    expect(() => sql.exec("UPDATE content_item_log SET modified_by = 'x'")).toThrow('append_only');
    expect(() => sql.exec('DELETE FROM content_item_log')).toThrow('append_only');
    sql.exec("INSERT INTO audit_log (actor, action_code) VALUES ('t', 'login')");
    expect(() => sql.exec("UPDATE audit_log SET actor = 'x'")).toThrow('append_only');
    sql.exec("INSERT INTO mcp_tool_call (tool_code, actor, status_code, duration_ms) VALUES ('get_content', 'assistant:claude', 'ok', 2)");
    expect(() => sql.exec('DELETE FROM mcp_tool_call')).toThrow('append_only');
  });

  it('erasure gate: identities and touches delete only for the contact named in meta', () => {
    const { sql } = fresh();
    sql.exec(`INSERT INTO contact (contact_uuid) VALUES ('019a0000-0000-7000-8000-00000000c001'), ('019a0000-0000-7000-8000-00000000c002');
      INSERT INTO contact_identity (contact_key, original_contact_key, channel_code, value_raw, value_normalized, source_code)
      VALUES (1, 1, 'email', 'a@x.io', 'a@x.io', 'manual'), (2, 2, 'email', 'b@x.io', 'b@x.io', 'manual');`);
    expect(() => sql.exec('DELETE FROM contact_identity WHERE contact_key = 1')).toThrow('no_hard_delete');
    sql.exec("INSERT INTO meta (meta_code, value_text) VALUES ('erasure_contact_key', '1')");
    sql.exec('DELETE FROM contact_identity WHERE contact_key = 1');
    expect(() => sql.exec('DELETE FROM contact_identity WHERE contact_key = 2')).toThrow('no_hard_delete');
    sql.exec("DELETE FROM meta WHERE meta_code = 'erasure_contact_key'");
    expect(sql.prepare('SELECT count(*) AS n FROM contact_identity').get()).toEqual({ n: 1 });
  });
});

describe('paths and redirects', () => {
  it('changing a published path inserts a 301 and keeps chains one hop', () => {
    const { sql } = fresh();
    const { key } = addItem(sql, { slug: 'old', status: 'published' });
    sql.prepare("UPDATE content_item SET slug = 'mid', path = '/mid/', row_version = 1 WHERE content_item_key = ?").run(key);
    sql.prepare("UPDATE content_item SET slug = 'new', path = '/new/', row_version = 2 WHERE content_item_key = ?").run(key);
    const live = sql.prepare('SELECT from_path, to_path_or_url, http_status, source_code FROM site_redirect WHERE deleted_at_utc IS NULL ORDER BY from_path').all();
    expect(live).toEqual([
      { from_path: '/mid/', to_path_or_url: '/new/', http_status: 301, source_code: 'auto' },
      { from_path: '/old/', to_path_or_url: '/new/', http_status: 301, source_code: 'auto' },
    ]);
    // moving back to an old path retires the redirect away from it
    sql.prepare("UPDATE content_item SET slug = 'old', path = '/old/', row_version = 3 WHERE content_item_key = ?").run(key);
    expect(sql.prepare('SELECT from_path, to_path_or_url FROM site_redirect WHERE deleted_at_utc IS NULL ORDER BY from_path').all())
      .toEqual([{ from_path: '/mid/', to_path_or_url: '/old/' }, { from_path: '/new/', to_path_or_url: '/old/' }]);
  });

  it('a draft path change makes no redirect', () => {
    const { sql } = fresh();
    const { key } = addItem(sql, { slug: 'draft' });
    sql.prepare("UPDATE content_item SET slug = 'draft-2', path = '/draft-2/', row_version = 1 WHERE content_item_key = ?").run(key);
    expect(sql.prepare('SELECT count(*) AS n FROM site_redirect').get()).toEqual({ n: 0 });
  });

  it('slug CHECK refuses bad slugs; only home has the empty slug', () => {
    const { sql } = fresh();
    for (const slug of ['About', 'a--b', '-a', 'a-', 'a_b', 'a b', 'é', '']) expect(() => addItem(sql, { slug, path: '/x/' }), slug).toThrow(/CHECK constraint/);
    expect(() => addItem(sql, { kind: 'home', slug: 'home', path: '/' })).toThrow(/CHECK constraint/);
    expect(() => addItem(sql, { slug: 'ok', path: '/No-Caps/' })).toThrow(/CHECK constraint/);
    expect(() => addItem(sql, { slug: 'a-1-b' })).not.toThrow();
  });

  it('two live items cannot share a path on one site', () => {
    const { sql } = fresh();
    addItem(sql, { slug: 'same' });
    expect(() => addItem(sql, { slug: 'same' })).toThrow(/UNIQUE/);
    expect(() => addItem(sql, { site: 'talent', slug: 'same' })).not.toThrow();
  });
});

describe('tree', () => {
  it('one home per site and locale', () => {
    const { sql } = fresh();
    addItem(sql, { kind: 'home' });
    expect(() => addItem(sql, { kind: 'home', path: '/home-2/' })).toThrow(/UNIQUE/);
    expect(() => addItem(sql, { kind: 'home', locale: 'es', path: '/es/' })).not.toThrow();
    expect(() => addItem(sql, { kind: 'home', site: 'talent' })).not.toThrow();
  });

  it('a child under another site or locale is refused', () => {
    const { sql } = fresh();
    const home = addItem(sql, { kind: 'home' });
    expect(() => addItem(sql, { site: 'talent', parent: home.key })).toThrow('parent_other_site_or_locale');
    expect(() => addItem(sql, { locale: 'es', parent: home.key })).toThrow('parent_other_site_or_locale');
    const child = addItem(sql, { parent: home.key });
    const talentHome = addItem(sql, { site: 'talent', kind: 'home' });
    expect(() => sql.prepare('UPDATE content_item SET parent_content_item_key = ?, row_version = 1 WHERE content_item_key = ?').run(talentHome.key, child.key))
      .toThrow('parent_other_site_or_locale');
  });

  it('kind rules, cycles, and trash with live children are refused', () => {
    const { sql } = fresh();
    const home = addItem(sql, { kind: 'home' });
    expect(() => addItem(sql, { collection: 'blog', slug: 'p', parent: home.key })).toThrow('parent_kind_not_allowed');
    const a = addItem(sql, { parent: home.key });
    const b = addItem(sql, { parent: a.key });
    expect(() => sql.prepare('UPDATE content_item SET parent_content_item_key = ?, row_version = 1 WHERE content_item_key = ?').run(b.key, a.key)).toThrow('parent_cycle');
    const trash = (k: number) => sql.prepare("UPDATE content_item SET deleted_at_utc = '2026-11-26T00:00:00.000Z', row_version = ? WHERE content_item_key = ?").run(rowVersion(sql, k), k);
    expect(() => trash(a.key)).toThrow('has_children');
    trash(b.key);
    trash(a.key);
    expect(sql.prepare('SELECT action_code FROM content_item_log WHERE content_item_key = ? ORDER BY content_item_log_key DESC LIMIT 1').get(a.key)).toEqual({ action_code: 'trash' });
    expect(() => sql.prepare('UPDATE content_item SET deleted_at_utc = NULL, row_version = ? WHERE content_item_key = ?').run(rowVersion(sql, b.key), b.key)).toThrow('parent_in_trash');
  });
});

describe('translations', () => {
  it('a second row for one locale in a translation group is refused', () => {
    const { sql } = fresh();
    const en = addItem(sql, { slug: 'about' });
    addItem(sql, { locale: 'es', slug: 'acerca', path: '/es/acerca/', translation: en.uuid });
    expect(() => addItem(sql, { locale: 'es', slug: 'acerca-2', path: '/es/acerca-2/', translation: en.uuid })).toThrow(/UNIQUE/);
  });

  it('members must share site and kind', () => {
    const { sql } = fresh();
    const en = addItem(sql, { slug: 'about' });
    expect(() => addItem(sql, { site: 'talent', slug: 'about', translation: en.uuid, locale: 'en' })).toThrow(/translation_group_mismatch|UNIQUE/);
    expect(() => addItem(sql, { kind: 'landing', locale: 'es', slug: 'x', path: '/es/x/', translation: en.uuid })).toThrow('translation_group_mismatch');
  });

  it('a locale the site does not have is refused (composite foreign key)', () => {
    const { sql } = fresh();
    expect(() => addItem(sql, { site: 'talent', locale: 'es', path: '/es/' })).toThrow(/FOREIGN KEY/);
  });
});

describe('search', () => {
  it('FTS5 MATCH returns the published item, diacritics folded, filtered by site and locale', () => {
    const { sql } = fresh();
    const pub = addItem(sql, { slug: 'menu', status: 'published', title: 'Café menu' });
    sql.prepare("INSERT INTO search_index (rowid, content_item_uuid, site_code, locale_code, title, summary, body) VALUES (?, ?, 'main', 'en', 'Café menu', '', 'Espresso and crème brûlée')").run(pub.key, pub.uuid);
    sql.prepare("INSERT INTO search_index (rowid, content_item_uuid, site_code, locale_code, title, summary, body) VALUES (999, 'other', 'talent', 'en', 'Cafe elsewhere', '', '')").run();
    const hits = sql.prepare("SELECT content_item_uuid FROM search_index WHERE search_index MATCH ? AND site_code = 'main' AND locale_code = 'en' ORDER BY rank").all('cafe');
    expect(hits).toEqual([{ content_item_uuid: pub.uuid }]);
    expect(sql.prepare('SELECT count(*) AS n FROM search_index WHERE search_index MATCH ?').get('creme')).toEqual({ n: 1 });
    // rebuild on unpublish: delete by rowid
    sql.prepare('DELETE FROM search_index WHERE rowid = ?').run(pub.key);
    expect(sql.prepare('SELECT count(*) AS n FROM search_index WHERE search_index MATCH ?').get('cafe')).toEqual({ n: 1 });
  });
});

describe('other guards', () => {
  it('code-injection allow-list takes bare https origins; scripts must sit on one', () => {
    const { sql } = fresh();
    const k = siteKey(sql, 'main');
    const set = (code: string, v: string) =>
      sql.prepare('UPDATE site_setting SET value_json = ?, row_version = row_version WHERE site_key = ? AND setting_code = ?').run(v, k, code);
    for (const bad of ['["http://x.io"]', '["https://x.io/path"]', '["https://*.x.io"]', '"https://x.io"']) expect(() => set('code_injection_script_origins', bad), bad).toThrow('bad_script_origin');
    set('code_injection_script_origins', '["https://cdn.example.com"]');
    expect(() => set('header_scripts', '["https://evil.example/a.js"]')).toThrow('script_origin_not_allowed');
    expect(() => set('header_scripts', '["https://cdn.example.com.evil.io/a.js"]')).toThrow('script_origin_not_allowed');
    set('header_scripts', '["https://cdn.example.com/a.js"]');
    expect(sql.prepare("SELECT count(*) AS n FROM site_setting WHERE setting_code = 'code_injection_script_origins'").get()).toEqual({ n: 2 });
  });

  it('media versions step by one and are recorded; the R2 prefix follows', () => {
    const { sql } = fresh();
    sql.exec("INSERT INTO media (media_uuid, mime_type, size_bytes, width_px, height_px) VALUES ('019a0000-0000-7000-8000-00000000m001', 'image/png', 10, 1, 1)");
    expect(() => sql.exec('UPDATE media SET current_version = 3, row_version = 1')).toThrow('media_version_step');
    sql.exec('UPDATE media SET current_version = 2, size_bytes = 20, row_version = 1');
    expect(sql.prepare('SELECT r2_key_prefix, row_version FROM media').get()).toEqual({ r2_key_prefix: '019a0000-0000-7000-8000-00000000m001/v2/', row_version: 2 });
    expect(sql.prepare('SELECT version_number, size_bytes FROM media_version ORDER BY 1').all()).toEqual([{ version_number: 1, size_bytes: 10 }, { version_number: 2, size_bytes: 20 }]);
  });

  it('preview tokens can only be revoked; passkey invites are single-use', () => {
    const { sql } = fresh();
    const item = addItem(sql);
    const hash = 'a'.repeat(64);
    sql.prepare("INSERT INTO preview_token (preview_token_uuid, token_sha256, content_item_key, created_by, expires_at_utc) VALUES ('019a0000-0000-7000-8000-00000000p001', ?, ?, 't', '2099-01-01T00:00:00.000Z')").run(hash, item.key);
    expect(() => sql.exec("UPDATE preview_token SET expires_at_utc = '2100-01-01T00:00:00.000Z'")).toThrow('preview_token_revoke_only');
    sql.exec("UPDATE preview_token SET revoked_at_utc = '2026-11-26T00:00:00.000Z'");
    expect(() => sql.exec('UPDATE preview_token SET revoked_at_utc = NULL')).toThrow('preview_token_revoke_only');
    expect(() => sql.prepare("INSERT INTO preview_token (preview_token_uuid, token_sha256, content_item_key, created_by, expires_at_utc) VALUES ('019a0000-0000-7000-8000-00000000p002', 'plain-token', ?, 't', '2099-01-01')").run(item.key)).toThrow(/CHECK/);

    sql.prepare("INSERT INTO passkey_invite (passkey_invite_uuid, token_sha256, user_email, created_by, expires_at_utc) VALUES ('019a0000-0000-7000-8000-00000000i001', ?, 'a@x.io', 't', '2099-01-01T00:00:00.000Z')").run(hash);
    sql.exec("UPDATE passkey_invite SET used_at_utc = '2026-11-26T00:00:00.000Z'");
    expect(() => sql.exec("UPDATE passkey_invite SET used_at_utc = '2026-11-27T00:00:00.000Z'")).toThrow('invite_already_used');
  });

  it('new sites get the default settings rows, including the code-injection allow-list', () => {
    const { sql } = fresh();
    const rows = sql.prepare("SELECT setting_code FROM site_setting s JOIN site_catalog c USING (site_key) WHERE c.site_code = 'talent' ORDER BY 1").all().map((r) => r.setting_code);
    expect(rows).toEqual(['code_injection_script_origins', 'footer_scripts', 'header_scripts', 'seo_description', 'seo_title_pattern', 'share_media_uuid', 'site_name', 'social_links']);
  });
});
