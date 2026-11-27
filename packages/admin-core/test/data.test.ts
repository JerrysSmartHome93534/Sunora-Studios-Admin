import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { auditStmt, readBody, route, runBatch, updateRow } from '../src/data.ts';
import { freshDb } from './helpers.ts';

async function setup() {
  const { db, sql } = await freshDb();
  const site = sql.prepare("SELECT site_key FROM site_catalog WHERE site_code = 'main'").get() as { site_key: number };
  const uuid = '01900000-0000-7000-8000-000000000001';
  sql.prepare("INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display) VALUES (?, ?, (SELECT collection_key FROM collection WHERE collection_code = 'blog'), 'en', 'news', 'News')").run(uuid, site.site_key);
  return { db: db as unknown as D1Database, sql, uuid };
}

describe('data layer', () => {
  it('updateRow + audit in one batch bumps row_version', async () => {
    const { db, sql, uuid } = await setup();
    const r = await runBatch(db, [updateRow(db, 'tag', 'tag_uuid', uuid, 1, { display: 'Updates' }, 'jerry@example.test'), auditStmt(db, 'jerry@example.test', 'tag.update', 'tag', uuid)]);
    expect(r).not.toBeInstanceOf(Response);
    const row = sql.prepare('SELECT display, row_version, modified_by FROM tag WHERE tag_uuid = ?').get(uuid) as Record<string, unknown>;
    expect(row).toMatchObject({ display: 'Updates', row_version: 2, modified_by: 'jerry@example.test' });
    expect((sql.prepare('SELECT count(*) n FROM audit_log').get() as { n: number }).n).toBe(1);
  });

  it('stale version -> 409 and nothing written (batch is atomic)', async () => {
    const { db, sql, uuid } = await setup();
    const r = await runBatch(db, [auditStmt(db, 'a@example.test', 'tag.update', 'tag', uuid), updateRow(db, 'tag', 'tag_uuid', uuid, 7, { display: 'X' }, 'a@example.test')]);
    expect(r).toBeInstanceOf(Response);
    expect((r as Response).status).toBe(409);
    expect((sql.prepare('SELECT count(*) n FROM audit_log').get() as { n: number }).n).toBe(0);
  });

  it('refuses to let callers set row_version or bad identifiers', async () => {
    const { db, uuid } = await setup();
    expect(() => updateRow(db, 'tag', 'tag_uuid', uuid, 1, { row_version: 9 }, 'a')).toThrow();
    expect(() => updateRow(db, 'tag; DROP', 'tag_uuid', uuid, 1, { display: 'x' }, 'a')).toThrow();
  });

  it('readBody rejects unknown keys and bad JSON', async () => {
    const schema = z.object({ a: z.string() }).strict();
    const bad = await readBody(new Request('http://x', { method: 'POST', body: '{"a":"1","b":2}' }), schema);
    expect((bad as Response).status).toBe(422);
    const junk = await readBody(new Request('http://x', { method: 'POST', body: '{' }), schema);
    expect((junk as Response).status).toBe(400);
    expect(await readBody(new Request('http://x', { method: 'POST', body: '{"a":"1"}' }), schema)).toEqual({ a: '1' });
  });

  it('route matches base paths only', () => {
    expect(route('/api/tags', 'tags')).toEqual([]);
    expect(route('/api/tags/abc/x', 'tags')).toEqual(['abc', 'x']);
    expect(route('/api/tagsx', 'tags')).toBeNull();
  });
});
