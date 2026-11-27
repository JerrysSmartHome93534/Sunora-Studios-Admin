#!/usr/bin/env node
// Generates docs/SCHEMA.md from the migrated database: every table and view with its doc comment, columns, indexes
// and triggers. Doc comments are the `--` lines directly above each CREATE in database/migrations/*.sql.
//   node tools/schema-doc.mjs            write docs/SCHEMA.md
//   node tools/schema-doc.mjs --check    exit 1 if docs/SCHEMA.md is stale or a table/view/index lacks a comment
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const migDir = new URL('database/migrations/', root);
export const docPath = fileURLToPath(new URL('docs/SCHEMA.md', root));

const CREATE = /^CREATE\s+(?:UNIQUE\s+)?(TABLE|VIEW|VIRTUAL\s+TABLE|INDEX|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)/i;

/** Parse migrations: file header comments and the comment above each CREATE. */
export function parseMigrations() {
  const files = readdirSync(migDir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
  const objects = new Map(); // name -> { file, kind, comment }
  const headers = [];
  for (const file of files) {
    const lines = readFileSync(new URL(file, migDir), 'utf8').split('\n');
    let i = 0;
    const head = [];
    while (i < lines.length && lines[i].startsWith('--')) head.push(lines[i++].replace(/^--\s?/, ''));
    headers.push({ file: file.replace(/\.sql$/, ''), text: head.join('\n').trim() });
    let buf = [];
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('--')) {
        buf.push(line.replace(/^--\s?/, ''));
        continue;
      }
      const m = CREATE.exec(line);
      if (m) objects.set(m[2], { file: file.replace(/\.sql$/, ''), kind: m[1].toUpperCase().replace(/\s+/, ' '), comment: buf.join(' ').trim() });
      buf = [];
    }
  }
  return { files, headers, objects };
}

/** Apply every migration to a fresh in-memory database. */
export function migratedDb(files = parseMigrations().files) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const f of files) db.exec(readFileSync(new URL(f, migDir), 'utf8'));
  return db;
}

/** Tables and views to document: everything in sqlite_master except SQLite internals and FTS5 shadow tables. */
function catalog(db) {
  const all = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const virtual = all.filter((o) => o.type === 'table' && /^CREATE VIRTUAL TABLE/i.test(o.sql)).map((o) => o.name);
  const shadow = new Set(virtual.flatMap((v) => ['data', 'idx', 'content', 'docsize', 'config'].map((s) => `${v}_${s}`)));
  return {
    relations: all.filter((o) => (o.type === 'table' || o.type === 'view') && !shadow.has(o.name)),
    indexes: all.filter((o) => o.type === 'index' && o.sql),
    triggers: all.filter((o) => o.type === 'trigger'),
  };
}

/** Names of tables, views and indexes without a doc comment (DATA_RULES.md: every index says which query needs it). */
export function missingDocs() {
  const { files, objects } = parseMigrations();
  const db = migratedDb(files);
  const { relations, indexes } = catalog(db);
  return [...relations, ...indexes].map((o) => o.name).filter((n) => !objects.get(n)?.comment);
}

const cell = (s) => String(s ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

function triggerEvent(sql) {
  const m = /CREATE\s+TRIGGER\s+\w+\s+(BEFORE|AFTER|INSTEAD\s+OF)\s+(INSERT|DELETE|UPDATE(?:\s+OF\s+[\w\s,]+?)?)\s+ON\s+(\w+)/i.exec(oneLine(sql));
  return m ? `${m[1].toUpperCase()} ${oneLine(m[2]).replace(/^update/i, 'UPDATE').replace(/\s+of\s+/i, ' OF ')}` : '?';
}

const UPDATE_RULE = `## Writing an UPDATE (row_version)

Every editable table has \`row_version\` and a \`<table>_row_version\` trigger. The API must write every UPDATE as:

\`\`\`sql
UPDATE content_item
SET title = ?1, draft_json = ?2, modified_by = ?3, row_version = ?4   -- ?4 = the row_version the client read
WHERE content_item_uuid = ?5;
\`\`\`

- \`row_version = ?\` (the version the client read) is **mandatory** in the SET list. If it differs from the stored
  version the trigger aborts with \`stale_row_version\`; the API answers **409**. An UPDATE that leaves row_version out
  is not checked, so the data layer's single update helper always adds it.
- Never compute the new version yourself: on success the trigger sets \`row_version = old + 1\` and
  \`modified_at_utc = now\`. Read it back with a SELECT after the UPDATE in the same batch: \`RETURNING\` shows the
  value before the trigger's bump (the sent version), so the new version is that plus one.
- \`meta.changes = 0\` means no row matched the uuid: answer 404.
- Errors arrive as \`D1_ERROR: <message>\`; match the code with \`includes()\`: \`stale_row_version\`, \`no_hard_delete\`,
  \`append_only\`, \`parent_other_site_or_locale\`, \`parent_kind_not_allowed\`, \`parent_cycle\`, \`has_children\`,
  \`parent_in_trash\`, \`translation_group_mismatch\`, \`bad_script_origin\`, \`script_origin_not_allowed\`,
  \`media_version_step\`, \`preview_token_revoke_only\`, \`invite_already_used\`, \`passkey_credential_fixed\`,
  \`merge_target_is_merged\`, \`merge_source_has_merges\`; UNIQUE and CHECK failures carry SQLite's own text.
- Removing is \`SET deleted_at_utc = ?, row_version = ?\`; DELETE is refused (\`no_hard_delete\`).
- The trigger relies on \`recursive_triggers\` being OFF (SQLite and D1 default; \`database/test\` asserts it).
`;

export function buildSchemaDoc() {
  const { files, headers, objects } = parseMigrations();
  const db = migratedDb(files);
  const { relations, indexes, triggers } = catalog(db);
  const out = [
    '# SCHEMA',
    '',
    '<!-- GENERATED by tools/schema-doc.mjs from database/migrations — do not edit; run `node tools/schema-doc.mjs` -->',
    '',
    `${relations.filter((r) => r.type === 'table').length} tables, ${relations.filter((r) => r.type === 'view').length} views, ` +
      `${indexes.length} indexes, ${triggers.length} triggers. Conventions: \`standards/DATA_RULES.md\`.`,
    '',
    UPDATE_RULE,
  ];
  for (const h of headers) {
    const rels = relations.filter((r) => objects.get(r.name)?.file === h.file).sort((a, b) => a.name.localeCompare(b.name));
    out.push(`## ${h.file}`, '', h.text.split('\n').map((l) => l.trimEnd()).join('\n'), '');
    for (const r of rels) {
      const isVirtual = /^CREATE VIRTUAL TABLE/i.test(r.sql);
      out.push(`### \`${r.name}\`${r.type === 'view' ? ' (view)' : isVirtual ? ' (FTS5 virtual table)' : ''}`, '', objects.get(r.name)?.comment || '**UNDOCUMENTED**', '');
      const cols = db.prepare(`PRAGMA table_xinfo("${r.name}")`).all();
      out.push('| Column | Type | Not null | Default | PK |', '|---|---|---|---|---|');
      for (const c of cols) {
        const generated = c.hidden === 2 || c.hidden === 3 ? ' (generated)' : '';
        out.push(`| \`${c.name}\` | ${cell(c.type)}${generated} | ${c.notnull ? 'yes' : ''} | ${cell(c.dflt_value)} | ${c.pk ? c.pk : ''} |`);
      }
      out.push('');
      const idx = indexes.filter((i) => i.tbl_name === r.name);
      if (idx.length) {
        out.push('Indexes:');
        for (const i of idx) out.push(`- \`${i.name}\`: ${objects.get(i.name)?.comment || '**UNDOCUMENTED**'} \`${oneLine(i.sql).replace(/^CREATE (UNIQUE )?INDEX \w+ ON /i, '$1')}\``);
        out.push('');
      }
      const trg = triggers.filter((t) => t.tbl_name === r.name);
      if (trg.length) {
        out.push('Triggers:');
        for (const t of trg) {
          const c = objects.get(t.name)?.comment;
          out.push(`- \`${t.name}\` (${triggerEvent(t.sql)})${c ? `: ${c}` : ''}`);
        }
        out.push('');
      }
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const missing = missingDocs();
  const text = buildSchemaDoc();
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(docPath, 'utf8');
    } catch {}
    if (missing.length) console.error(`schema-doc: no doc comment for ${missing.join(', ')}`);
    if (current !== text) console.error('schema-doc: docs/SCHEMA.md is stale; run node tools/schema-doc.mjs');
    process.exit(missing.length || current !== text ? 1 : 0);
  }
  writeFileSync(docPath, text);
  console.log(`wrote docs/SCHEMA.md${missing.length ? ` (undocumented: ${missing.join(', ')})` : ''}`);
}
