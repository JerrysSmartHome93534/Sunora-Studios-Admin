import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSchemaDoc, docPath, missingDocs } from '../../tools/schema-doc.mjs';
import { applySql, makeDb } from '../test-d1.ts';
import { fresh, seedFile } from './helpers.ts';

const root = new URL('../../', import.meta.url).pathname;

describe('seeds', () => {
  it('config-apply seed SQL (freshly generated) applies on top of the migrations, twice, keeping site_key', () => {
    const out = mkdtempSync(join(tmpdir(), 'seed-'));
    execFileSync('node', ['tools/config-apply.mjs', '--config', 'config/demo.site.config.jsonc', '--demo', '--out', out], { cwd: root });
    const seed = readFileSync(join(out, 'database/seed/0000_site_catalog.sql'), 'utf8');
    expect(seed).toBe(seedFile('0000_site_catalog.sql'));
    const { sql } = makeDb();
    applySql(sql, seed);
    const before = sql.prepare('SELECT site_key, site_code FROM site_catalog ORDER BY site_key').all();
    applySql(sql, seedFile('demo/0001_demo_content.sql'));
    applySql(sql, seed);
    expect(sql.prepare('SELECT site_key, site_code FROM site_catalog ORDER BY site_key').all()).toEqual(before);
    expect(sql.prepare('SELECT s.site_code, l.locale_code, l.is_default FROM site_locale l JOIN site_catalog s USING (site_key) ORDER BY 1, l.sort_order').all()).toEqual([
      { site_code: 'main', locale_code: 'en', is_default: 1 },
      { site_code: 'main', locale_code: 'es', is_default: 0 },
      { site_code: 'talent', locale_code: 'en', is_default: 1 },
    ]);
  });

  it('demo seed applies cleanly and is re-runnable', () => {
    const { sql } = fresh();
    const files = ['demo/0001_demo_content.sql', 'demo/0002_demo_inbox.sql', 'demo/0900_insights.sql'];
    files.forEach((f) => applySql(sql, seedFile(f)));
    const counts = () => sql.prepare(`SELECT
      (SELECT count(*) FROM content_item) AS items, (SELECT count(*) FROM content_item_log) AS revisions, (SELECT count(*) FROM snippet) AS snippets,
      (SELECT count(*) FROM menu_item) AS menu_items, (SELECT count(*) FROM messages) AS messages, (SELECT count(*) FROM contact) AS contacts,
      (SELECT count(*) FROM contact_touch_log) AS touches, (SELECT count(*) FROM contact_consent_log) AS consents,
      (SELECT count(*) FROM board_cards) AS cards, (SELECT count(*) FROM media_version) AS media_versions, (SELECT count(*) FROM search_index) AS searchable`).get();
    const first = counts();
    expect(first).toEqual({ items: 18, revisions: 18, snippets: 2, menu_items: 4, messages: 3, contacts: 2, touches: 3, consents: 2, cards: 3, media_versions: 2, searchable: 14 });
    files.forEach((f) => applySql(sql, seedFile(f)));
    expect(counts()).toEqual(first);
    const insight = () => sql.prepare('SELECT (SELECT count(*) FROM analytics_daily) AS traffic, (SELECT count(*) FROM visit_daily_vitals) AS vitals, (SELECT count(*) FROM mcp_tool_call) AS mcp, (SELECT count(*) FROM job_run) AS jobs, (SELECT count(*) FROM table_count_snapshot) AS snaps, (SELECT count(*) FROM release) AS releases').get() as Record<string, number>;
    const ins = insight();
    expect(ins.traffic).toBeGreaterThan(1000);
    expect(ins.vitals).toBe(60);
    expect(ins.mcp).toBeGreaterThan(100);
    expect(ins.jobs).toBe(56);
    expect(ins.releases).toBe(4);
    files.forEach((f) => applySql(sql, seedFile(f)));
    expect(insight()).toEqual(ins);
    expect(sql.prepare("SELECT count(*) AS n FROM visit_daily_vitals WHERE lcp_p75_ms BETWEEN 100 AND 5000").get()).toEqual({ n: 60 });
    expect(sql.prepare("SELECT content_item_uuid FROM search_index WHERE search_index MATCH 'cafe' AND locale_code = 'en'").all()).toEqual([
      { content_item_uuid: '019a0000-0000-7000-8000-000000000104' },
      { content_item_uuid: '019a0000-0000-7000-8000-000000000121' },
    ]);
  });
});

describe('schema doc', () => {
  it('every table, view and index has a doc comment', () => {
    expect(missingDocs()).toEqual([]);
  });

  it('docs/SCHEMA.md is current and generation is deterministic', () => {
    const a = buildSchemaDoc();
    expect(buildSchemaDoc()).toBe(a);
    expect(readFileSync(docPath, 'utf8')).toBe(a);
  });
});
