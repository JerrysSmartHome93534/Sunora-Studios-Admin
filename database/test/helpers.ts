import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { uuidv7 } from '../../packages/core/src/ids.ts';
import { applySql, makeDb } from '../test-d1.ts';

export const seedFile = (rel: string) => readFileSync(new URL(`../seed/${rel}`, import.meta.url), 'utf8');

/** Migrations + the generated site seed (demo config: main en+es, talent en). */
export function fresh() {
  const t = makeDb();
  applySql(t.sql, seedFile('0000_site_catalog.sql'));
  return t;
}

export const siteKey = (sql: DatabaseSync, code: string) =>
  (sql.prepare('SELECT site_key FROM site_catalog WHERE site_code = ?').get(code) as { site_key: number }).site_key;

export interface Item {
  site?: string;
  locale?: string;
  kind?: string;
  slug?: string;
  path?: string;
  parent?: number | null;
  translation?: string;
  status?: 'draft' | 'published';
  title?: string;
  /** Collection code (entries only); the path defaults to locale prefix + collection prefix + slug. */
  collection?: string;
}

export const collectionOf = (sql: DatabaseSync, code: string) =>
  sql.prepare('SELECT collection_key, path_prefix FROM collection WHERE collection_code = ?').get(code) as { collection_key: number; path_prefix: string };

/** Insert a content item; returns its key and uuid. */
export function addItem(sql: DatabaseSync, i: Item = {}) {
  const uuid = uuidv7();
  const kind = i.kind ?? (i.collection ? 'entry' : 'page');
  const col = i.collection ? collectionOf(sql, i.collection) : null;
  const slug = i.slug ?? (kind === 'home' ? '' : `p-${uuid.slice(-8)}`);
  const status = i.status ?? 'draft';
  const r = sql
    .prepare(
      `INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, parent_content_item_key, slug, path, title, status_code, published_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(uuid, siteKey(sql, i.site ?? 'main'), i.locale ?? 'en', i.translation ?? uuid, kind, col?.collection_key ?? null, i.parent ?? null, slug,
      i.path ?? (col ? `${(i.locale ?? 'en') === 'en' ? '' : `/${i.locale}`}${col.path_prefix}${slug}/` : slug ? `/${slug}/` : '/'), i.title ?? 'T', status,
      status === 'published' ? '2026-11-01T00:00:00.000Z' : null);
  return { key: Number(r.lastInsertRowid), uuid };
}

export const rowVersion = (sql: DatabaseSync, key: number) =>
  (sql.prepare('SELECT row_version FROM content_item WHERE content_item_key = ?').get(key) as { row_version: number }).row_version;
