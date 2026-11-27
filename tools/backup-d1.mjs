#!/usr/bin/env node
// Table-by-table D1 backup. `wrangler d1 export` refuses databases holding FTS5 virtual tables (search_index), so this reads
// the catalog (sqlite_master) and dumps every real table as NDJSON through the D1 HTTP query API (or a local SQLite file).
// Search is derived data: skipped here, rebuilt from published content by tools/rebuild-search.mjs after a restore.
// Usage: backup-d1.mjs --config <file> [--demo] [--out <dir>] [--dry-run] [--local <persist-dir|file.sqlite>] [--name <project>]
// Output: <out>/<project>/<YYYY-MM-DD_HHMM>/{<table>.ndjson, schema.sql, manifest.json, WHY.txt}
// Remote needs a token file (CF_TOKEN_FILE, default /srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt): read-only calls
// (list databases, POST .../query with SELECT only). Never prints the token.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../packages/core/src/config.ts';

const here = dirname(fileURLToPath(import.meta.url));
const T = resolve(here, '../..'); // template / project root (holds 09_backups)
const API = 'https://api.cloudflare.com/client/v4';
const PAGE = 1000;

/** The .sqlite file inside a wrangler --persist-to dir (or the file itself). Exactly one database must be there. */
export function findSqlite(path) {
  const p = resolve(path);
  if (statSync(p).isFile()) return p;
  const found = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith('.sqlite') && e.name !== 'metadata.sqlite') found.push(f);
    }
  };
  walk(p);
  if (found.length !== 1) throw new Error(`expected exactly one D1 .sqlite under ${p}, found ${found.length}`);
  return found[0];
}

const q = (id) => `"${id.replaceAll('"', '""')}"`;

/** Names of virtual tables and their shadow tables: derived data, not backed up. */
export function derivedTables(master) {
  const virt = master.filter((r) => r.type === 'table' && /^CREATE VIRTUAL TABLE/i.test(r.sql ?? '')).map((r) => r.name);
  return new Set(master.filter((r) => r.type === 'table' && virt.some((v) => r.name === v || r.name.startsWith(`${v}_`))).map((r) => r.name));
}

const enc = (v) => (v instanceof Uint8Array ? { $blob: Buffer.from(v).toString('base64') } : typeof v === 'bigint' ? Number(v) : v);

/** Dump through `query(sql) -> rows`. Returns the manifest. */
export async function dump(query, outDir, meta) {
  mkdirSync(outDir, { recursive: true });
  const master = await query("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid");
  const derived = derivedTables(master);
  const skip = (n) => n.startsWith('sqlite_') || n.startsWith('_cf_') || derived.has(n);
  const tables = master.filter((r) => r.type === 'table' && !skip(r.name));
  const manifest = { ...meta, created_utc: new Date().toISOString(), tables: [], skipped: [...derived].sort(), search_note: 'search_index is derived; rebuild with tools/rebuild-search.mjs' };
  for (const t of tables) {
    const lines = [];
    for (let off = 0; ; off += PAGE) {
      const rows = await query(`SELECT * FROM ${q(t.name)} ${/WITHOUT ROWID/i.test(t.sql) ? '' : 'ORDER BY rowid '}LIMIT ${PAGE} OFFSET ${off}`);
      for (const r of rows) lines.push(JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, enc(v)]))));
      if (rows.length < PAGE) break;
    }
    const body = lines.length ? lines.join('\n') + '\n' : '';
    const file = `${t.name}.ndjson`;
    writeFileSync(join(outDir, file), body);
    const [{ n }] = await query(`SELECT count(*) AS n FROM ${q(t.name)}`);
    if (Number(n) !== lines.length) throw new Error(`row count mismatch on ${t.name}: counted ${n}, wrote ${lines.length}`);
    manifest.tables.push({ name: t.name, rows: lines.length, file, sha256: createHash('sha256').update(body).digest('hex') });
  }
  const ddl = master
    .filter((r) => !skip(r.name) && !skip(r.tbl_name) && !r.name.startsWith('sqlite_'))
    .map((r) => `${r.sql};`);
  const schema = `-- schema of ${meta.project} (search_index and its shadow tables omitted: rebuild with tools/rebuild-search.mjs)\n${ddl.join('\n')}\n`;
  writeFileSync(join(outDir, 'schema.sql'), schema);
  manifest.schema_sha256 = createHash('sha256').update(schema).digest('hex');
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(join(outDir, 'WHY.txt'), `${meta.why}\nRestore: apply schema.sql (or migrations), load each NDJSON table, then node tools/rebuild-search.mjs.\n`);
  return manifest;
}

export function localQuery(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  return async (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
}

async function remoteQuery(cfg) {
  const tokenFile = process.env.CF_TOKEN_FILE ?? '/srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt';
  const token = readFileSync(tokenFile, 'utf8').trim();
  const acc = cfg.cloudflare.account_id;
  const call = async (path, body) => {
    const res = await fetch(`${API}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json();
    if (!j.success) throw new Error(`Cloudflare ${path}: ${JSON.stringify(j.errors)}`);
    return j.result;
  };
  const dbs = await call(`/accounts/${acc}/d1/database?name=${encodeURIComponent(cfg.resources.d1)}`);
  const id = dbs.find((d) => d.name === cfg.resources.d1)?.uuid;
  if (!id) throw new Error(`D1 database ${cfg.resources.d1} not found`);
  return async (sql) => (await call(`/accounts/${acc}/d1/database/${id}/query`, { sql }))[0].results;
}

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const get = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
    const config = get('--config');
    const local = get('--local');
    const cfg = config ? await loadConfig(resolve(config), { demo: argv.includes('--demo') }) : null;
    const project = cfg?.project.id ?? get('--name');
    if (!project) throw new Error('usage: backup-d1 --config <file> [--out <dir>] [--dry-run] [--local <dir>]  (or --name <project> with --local)');
    const out = join(resolve(get('--out') ?? join(T, '09_backups/db')), project, stamp());
    if (argv.includes('--dry-run')) {
      console.log(`backup-d1 DRY-RUN project=${project} (no network calls, nothing written)`);
      console.log(local ? `  read local SQLite: ${local}` : `  GET  /accounts/${cfg.cloudflare.account_id}/d1/database?name=${cfg.resources.d1}`);
      console.log(local ? '' : `  POST /accounts/${cfg.cloudflare.account_id}/d1/database/<id>/query   SELECT ... FROM sqlite_master; then SELECT * per table, ${PAGE} rows a page`);
      console.log(`  write ${out}/{<table>.ndjson, schema.sql, manifest.json, WHY.txt}`);
      console.log('  skip sqlite_*, _cf_*, search_index and its FTS shadow tables (rebuild: tools/rebuild-search.mjs)');
      process.exit(0);
    }
    const query = local ? localQuery(findSqlite(local)) : await remoteQuery(cfg);
    const m = await dump(query, out, { project, source: local ? 'local' : 'remote', why: get('--why') ?? `Backup before a change to ${project} (${local ? 'local state' : 'remote D1'}).` });
    console.log(`backup-d1: ${m.tables.length} tables, ${m.tables.reduce((a, t) => a + t.rows, 0)} rows -> ${out}`);
    console.log(`skipped (derived): ${m.skipped.join(', ') || 'none'}`);
  } catch (e) {
    console.error(`backup-d1: ${e.message}`);
    process.exit(1);
  }
}
