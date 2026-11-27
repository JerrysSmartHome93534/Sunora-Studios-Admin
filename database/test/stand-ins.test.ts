import { describe, expect, it } from 'vitest';
import { makeEnv } from '../test-d1.ts';
import { memoryBucket } from '../test-r2.ts';

describe('D1 stand-in', () => {
  it('prepare/bind/first/all/run/raw behave like D1', async () => {
    const { env } = makeEnv();
    const db = env.DB;
    const r = await db.prepare("INSERT INTO audit_log (actor, action_code) VALUES (?, 'login')").bind('t').run();
    expect(r.meta.changes).toBe(1);
    expect(r.meta.last_row_id).toBe(1);
    expect(await db.prepare('SELECT actor FROM audit_log WHERE audit_log_key = ?').bind(1).first('actor')).toBe('t');
    expect(await db.prepare('SELECT actor FROM audit_log WHERE audit_log_key = ?').bind(2).first()).toBeNull();
    expect((await db.prepare('SELECT actor, action_code FROM audit_log').all()).results).toEqual([{ actor: 't', action_code: 'login' }]);
    expect(await db.prepare('SELECT actor, action_code FROM audit_log').raw()).toEqual([['t', 'login']]);
    await expect(db.prepare('SELECT 1 AS x').first('y')).rejects.toThrow('D1_COLUMN_NOTFOUND');
    expect(await db.prepare('SELECT ? AS b').bind(true).first('b')).toBe(1);
    await expect(db.prepare('SELECT ? AS u').bind(undefined).first()).rejects.toThrow('D1_TYPE_ERROR');
  });

  it('LIKE patterns over 50 bytes throw; trigger errors arrive as D1_ERROR', async () => {
    const { env } = makeEnv();
    await expect(env.DB.prepare('SELECT 1 FROM audit_log WHERE actor LIKE ?').bind('x'.repeat(51)).all()).rejects.toThrow('LIKE or GLOB pattern too complex');
    await env.DB.prepare('SELECT 1 FROM audit_log WHERE actor LIKE ?').bind('x'.repeat(50)).all();
    await env.DB.prepare("INSERT INTO audit_log (actor, action_code) VALUES ('t', 'login')").run();
    await expect(env.DB.prepare('DELETE FROM audit_log').run()).rejects.toThrow(/^D1_ERROR: append_only/);
  });

  it('batch is atomic', async () => {
    const { env, sql } = makeEnv();
    const ins = (a: string) => env.DB.prepare("INSERT INTO audit_log (actor, action_code) VALUES (?, 'x')").bind(a);
    await expect(env.DB.batch([ins('a'), env.DB.prepare('DELETE FROM audit_log'), ins('b')])).rejects.toThrow('append_only');
    expect(sql.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 0 });
    await env.DB.batch([ins('a'), ins('b')]);
    expect(sql.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 2 });
  });

  it('stopBefore holds later migrations back', () => {
    const { sql, migrateRest } = makeEnv('0005');
    const has = (t: string) => sql.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = ?").get(t);
    expect(has('content_item')).toEqual({ n: 0 });
    migrateRest();
    expect(has('content_item')).toEqual({ n: 1 });
  });
});

describe('R2 stand-in', () => {
  it('put/get/head/list/delete and injected put failures', async () => {
    const b = memoryBucket();
    await b.put('u/v1/w640.webp', 'abc', { httpMetadata: { contentType: 'image/webp' } });
    await b.put('u/v2/w640.webp', new Uint8Array([1, 2]));
    expect((await b.head('u/v1/w640.webp'))?.size).toBe(3);
    expect(await new Response((await b.get('u/v1/w640.webp'))!.body).text()).toBe('abc');
    expect((await b.list({ prefix: 'u/v1/' })).objects.map((o) => o.key)).toEqual(['u/v1/w640.webp']);
    const page = await b.list({ limit: 1 });
    expect(page.truncated).toBe(true);
    expect((await b.list({ limit: 1, cursor: page.cursor })).objects.map((o) => o.key)).toEqual(['u/v2/w640.webp']);
    await b.delete(['u/v1/w640.webp']);
    expect(await b.get('u/v1/w640.webp')).toBeNull();
    b.failPutAfter = 0;
    await expect(b.put('x', 'y')).rejects.toThrow('injected');
  });
});
