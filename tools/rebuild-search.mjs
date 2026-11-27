#!/usr/bin/env node
// Rebuild search_index (FTS5, derived data) from published content. Run after restoring a backup: backups skip search_index.
// Same rules as Publish (packages/admin-core .../content/model.ts searchStmts): published, not deleted, not noindex;
// body = block text + string field values.
// Usage: rebuild-search.mjs --local <persist-dir|file.sqlite>     rebuild in place (local state)
//        rebuild-search.mjs --local <...> --print-sql              print the SQL only (apply to remote yourself, after a backup)
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { blocksText } from '../packages/core/src/blocks.ts';
import { plainText } from '../packages/core/src/sanitize.ts';
import { findSqlite } from './backup-d1.mjs';

const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };

/** Returns SQL statements (DELETE all, then one INSERT per item). */
export function searchSql(db) {
  const rows = db.prepare(`SELECT c.content_item_key AS k, c.content_item_uuid AS u, s.site_code AS site, c.locale_code AS loc, c.title, c.summary, c.blocks_json, c.fields_json
    FROM content_item c JOIN site_catalog s ON s.site_key = c.site_key
    WHERE c.status_code = 'published' AND c.deleted_at_utc IS NULL AND c.is_noindex = 0 ORDER BY c.content_item_key`).all();
  const out = ['DELETE FROM search_index;'];
  for (const r of rows) {
    const extra = Object.values(parse(r.fields_json, {})).filter((v) => typeof v === 'string' && v.length < 5000 && !/^[0-9a-f-]{36}$/.test(v));
    const body = [blocksText(parse(r.blocks_json, [])), ...extra.map(plainText)].filter(Boolean).join('\n');
    out.push(`INSERT INTO search_index (rowid, content_item_uuid, site_code, locale_code, title, summary, body) VALUES (${r.k}, ${lit(r.u)}, ${lit(r.site)}, ${lit(r.loc)}, ${lit(r.title)}, ${lit(r.summary)}, ${lit(body)});`);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const local = argv.includes('--local') ? argv[argv.indexOf('--local') + 1] : null;
    if (!local) throw new Error('usage: rebuild-search.mjs --local <persist-dir|file.sqlite> [--print-sql]');
    const db = new DatabaseSync(findSqlite(local));
    const sql = searchSql(db);
    if (argv.includes('--print-sql')) console.log(sql.join('\n'));
    else {
      db.exec(`BEGIN;\n${sql.join('\n')}\nCOMMIT;`);
      console.log(`rebuild-search: ${sql.length - 1} items indexed`);
    }
  } catch (e) {
    console.error(`rebuild-search: ${e.message}`);
    process.exit(1);
  }
}
