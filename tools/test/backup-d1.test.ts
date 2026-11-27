import { readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { demoConfig, localState, repo, run, scratch, shims } from './helpers-setup.ts';

const tmp = scratch('backup');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('backup-d1 --local', { timeout: 60_000 }, () => {
  it('dumps every real table with matching row counts and checksums, skips FTS tables', () => {
    const st = localState(tmp);
    const out = join(tmp, 'out');
    const r = run(join(repo, 'tools/backup-d1.sh'), ['--config', demoConfig, '--demo', '--local', st.persist, '--out', out], process.env);
    expect(r.code, r.out).toBe(0);
    const [stamp] = readdirSync(join(out, 'demo'));
    const dir = join(out, 'demo', stamp!);
    expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2}_\d{4}$/);
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const src = new DatabaseSync(st.file, { readOnly: true });
    const real = (src.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE 'search\\_index%' ESCAPE '\\'").all() as { name: string }[]).map((x) => x.name).sort();
    expect(m.tables.map((t: { name: string }) => t.name).sort()).toEqual(real);
    expect(real.length).toBeGreaterThan(20);
    let rows = 0;
    for (const t of m.tables as { name: string; rows: number; file: string; sha256: string }[]) {
      const n = (src.prepare(`SELECT count(*) AS n FROM "${t.name}"`).get() as { n: number }).n;
      const body = readFileSync(join(dir, t.file), 'utf8');
      expect(t.rows, t.name).toBe(n);
      expect(body.split('\n').filter(Boolean)).toHaveLength(n);
      expect(createHash('sha256').update(body).digest('hex')).toBe(t.sha256);
      rows += n;
    }
    expect(rows).toBeGreaterThan(500);
    expect(m.skipped).toContain('search_index');
    expect(m.skipped).toContain('search_index_data');
    expect(existsSync(join(dir, 'search_index.ndjson'))).toBe(false);
    expect(readdirSync(dir).filter((f) => f.startsWith('search_index'))).toEqual([]);
    const schema = readFileSync(join(dir, 'schema.sql'), 'utf8');
    expect(schema).toContain('CREATE TABLE content_item');
    expect(schema).not.toContain('CREATE VIRTUAL TABLE');
    expect(readFileSync(join(dir, 'WHY.txt'), 'utf8')).toContain('rebuild-search');
    // the dumped schema loads into a fresh database
    const fresh = new DatabaseSync(':memory:');
    fresh.exec(schema);
    expect((fresh.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get() as { n: number }).n).toBe(real.length);
  });

  it('--dry-run makes no call and writes nothing', () => {
    const s = shims(tmp);
    const out = join(tmp, 'dry');
    const r = run(join(repo, 'tools/backup-d1.sh'), ['--config', demoConfig, '--demo', '--dry-run', '--out', out], s.env);
    expect(r.code, r.out).toBe(0);
    expect(r.out.replace(/ +/g, ' ')).toContain('POST /accounts/demo-account/d1/database/<id>/query');
    expect(s.calls()).toBe('');
    expect(existsSync(out)).toBe(false);
  });
});

describe('rebuild-search', { timeout: 60_000 }, () => {
  it('restores search hits on a database whose search_index is empty', () => {
    const st = localState(join(tmp, 'rb'), { search: false });
    const q = () => {
      const db = new DatabaseSync(st.file, { readOnly: true });
      const rows = db.prepare("SELECT content_item_uuid FROM search_index WHERE search_index MATCH 'cafe' AND locale_code = 'en' ORDER BY 1").all();
      const total = (db.prepare('SELECT count(*) AS n FROM search_index').get() as { n: number }).n;
      db.close();
      return { rows, total };
    };
    expect(q()).toEqual({ rows: [], total: 0 });
    const r = run('node', ['tools/rebuild-search.mjs', '--local', st.persist], process.env);
    expect(r.code, r.out).toBe(0);
    const after = q();
    expect(after.total).toBeGreaterThan(5);
    expect(after.rows).toEqual([{ content_item_uuid: '019a0000-0000-7000-8000-000000000104' }, { content_item_uuid: '019a0000-0000-7000-8000-000000000121' }]);
    // idempotent
    expect(run('node', ['tools/rebuild-search.mjs', '--local', st.persist], process.env).code).toBe(0);
    expect(q().total).toBe(after.total);
  });
});
