// The content item model: reading rows, the editable data, paths, where-used and search statements.
// Rules (standards/CONTENT_MODEL.md section 6): a published item's pending edits wait in draft_json; a never-published
// item is edited in place. An unpublished item that still carries a pending draft keeps using it.

import { blockCollections, blockMedia, blockSnippets, blocksText, parseBlocks, type Block } from '@tpl/core/blocks';
import type { CollectionField, CollectionInfo, ListStyle } from '@tpl/core/collections';
import { plainText } from '@tpl/core/sanitize';
import { fieldsFor, fieldsSchema, kindSpec, mediaFieldCodes, SLUG_RE } from '@tpl/core/kinds';
import { z } from 'zod';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s);

/** What a person edits. A draft stores this whole object; Publish copies it to the live columns. */
export interface ItemData {
  title: string;
  slug: string;
  summary: string;
  fields: Record<string, unknown>;
  blocks: Block[];
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  share_media_uuid: string | null;
  is_noindex: boolean;
  is_featured: boolean;
  tag_uuids: string[];
  author_uuids: string[];
}

export interface ItemRow {
  content_item_key: number;
  content_item_uuid: string;
  site_key: number;
  site_code: string;
  locale_code: string;
  translation_uuid: string;
  content_kind_code: string;
  parent_content_item_key: number | null;
  parent_uuid: string | null;
  sort_order: number;
  slug: string;
  path: string;
  title: string;
  summary: string;
  fields_json: string;
  blocks_json: string;
  draft_json: string | null;
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  share_media_uuid: string | null;
  is_noindex: number;
  is_featured: number;
  status_code: 'draft' | 'published' | 'unpublished';
  published_at_utc: string | null;
  /** Set on the first publish only; the article date. */
  first_published_at_utc: string | null;
  publish_at_utc: string | null;
  unpublish_at_utc: string | null;
  assistant_touched: number;
  is_test: number;
  modified_by: string;
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
  /** Entries only: the collection (migration 0012) and, joined, its code, prefix and extra field codes. */
  collection_key: number | null;
  manual_position: number | null;
  collection_code: string | null;
  collection_prefix: string | null;
  collection_fields_json: string | null;
}

export const ITEM_SELECT = `SELECT i.*, s.site_code, p.content_item_uuid AS parent_uuid,
  col.collection_code, col.path_prefix AS collection_prefix, col.fields_json AS collection_fields_json
  FROM content_item i JOIN site_catalog s ON s.site_key = i.site_key
  LEFT JOIN content_item p ON p.content_item_key = i.parent_content_item_key
  LEFT JOIN collection col ON col.collection_key = i.collection_key`;

/** The collection's extra field codes for an entry ([] for every other kind). */
export const extraOf = (row: Pick<ItemRow, 'collection_fields_json'>): string[] => parseJson<string[]>(row.collection_fields_json, []);

/** Reference-check scope of an existing item (checkRefs). */
export const scopeOf = (row: Pick<ItemRow, 'site_key' | 'locale_code' | 'collection_key' | 'collection_fields_json'>, locale = row.locale_code) => ({ site_key: row.site_key, locale_code: locale, collection_key: row.collection_key, extra: extraOf(row) });

// ---------------------------------------------------------------------------------------------------------------
// Collections (config-only: site.config.jsonc -> config-apply seed -> the collection table)

export interface CollectionRow {
  collection_key: number;
  collection_uuid: string;
  site_key: number;
  site_code: string;
  collection_code: string;
  label: string;
  path_prefix: string;
  list_style: ListStyle;
  show_dates: number;
  has_feed: number;
  page_size: number;
  fields_json: string;
  sort_order: number;
}

export const COLLECTION_SELECT = 'SELECT c.*, s.site_code FROM collection c JOIN site_catalog s ON s.site_key = c.site_key';

export const collectionInfo = (r: CollectionRow): CollectionInfo => ({
  code: r.collection_code,
  uuid: r.collection_uuid,
  label: r.label,
  site: r.site_code,
  path_prefix: r.path_prefix,
  list_style: r.list_style,
  show_dates: r.show_dates === 1,
  feed: r.has_feed === 1,
  page_size: r.page_size,
  fields: parseJson<CollectionField[]>(r.fields_json, []),
});

/** Live collections, in config order (optionally of one site). */
export async function listCollections(db: D1Database, siteKey: number | null = null): Promise<CollectionRow[]> {
  return (await db.prepare(`${COLLECTION_SELECT} WHERE c.deleted_at_utc IS NULL AND (? IS NULL OR c.site_key = ?) ORDER BY s.sort_order, c.sort_order, c.collection_code`).bind(siteKey, siteKey).all<CollectionRow>()).results;
}

export const loadCollection = (db: D1Database, code: string) => db.prepare(`${COLLECTION_SELECT} WHERE c.collection_code = ? AND c.deleted_at_utc IS NULL`).bind(code).first<CollectionRow>();

export const loadItem = (db: D1Database, uuid: string) => db.prepare(`${ITEM_SELECT} WHERE i.content_item_uuid = ?`).bind(uuid).first<ItemRow>();

export function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** Stable JSON (sorted keys) so equal data compares equal whatever order it arrived in. */
export function canon(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x !== null && typeof x === 'object') return Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, val]) => [k, walk(val)]));
    return x;
  };
  return JSON.stringify(walk(v));
}

export async function itemLinks(db: D1Database, key: number): Promise<{ tag_uuids: string[]; author_uuids: string[] }> {
  const [t, a] = await db.batch<{ uuid: string }>([
    db.prepare('SELECT t.tag_uuid AS uuid FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE ct.content_item_key = ? AND t.deleted_at_utc IS NULL ORDER BY t.tag_uuid').bind(key),
    db.prepare('SELECT a.author_uuid AS uuid FROM content_author ca JOIN author a ON a.author_key = ca.author_key WHERE ca.content_item_key = ? AND a.deleted_at_utc IS NULL ORDER BY ca.sort_order, a.slug').bind(key),
  ]);
  return { tag_uuids: t!.results.map((r) => r.uuid), author_uuids: a!.results.map((r) => r.uuid) };
}

export function liveData(row: ItemRow, links: { tag_uuids: string[]; author_uuids: string[] }): ItemData {
  return {
    title: row.title,
    slug: row.slug,
    summary: row.summary,
    fields: parseJson<Record<string, unknown>>(row.fields_json, {}),
    blocks: parseJson<Block[]>(row.blocks_json, []),
    seo_title: row.seo_title,
    seo_description: row.seo_description,
    canonical_url: row.canonical_url,
    share_media_uuid: row.share_media_uuid,
    is_noindex: row.is_noindex === 1,
    is_featured: row.is_featured === 1,
    ...links,
  };
}

/** The pending draft as full data (links come from the live rows when the draft predates them), or null. */
export const pendingDraft = (row: ItemRow, links: { tag_uuids: string[]; author_uuids: string[] }): ItemData | null =>
  row.draft_json === null ? null : { ...liveData(row, links), ...parseJson<Partial<ItemData>>(row.draft_json, {}) };

/** Edits go to draft_json for a published item and for one that already holds a pending draft. */
export const usesDraft = (row: ItemRow): boolean => row.status_code === 'published' || row.draft_json !== null;

export function effectiveData(row: ItemRow, links: { tag_uuids: string[]; author_uuids: string[] }): ItemData {
  return pendingDraft(row, links) ?? liveData(row, links);
}

// ---------------------------------------------------------------------------------------------------------------
// Validating incoming data

const nullableUuid = z.string().regex(UUID_RE).nullable();
export const dataPatchSchema = z.strictObject({
  title: z.string().max(300),
  slug: z.string().max(100),
  summary: z.string().max(2000),
  fields: z.record(z.string(), z.unknown()),
  blocks: z.array(z.unknown()).max(300),
  seo_title: z.string().max(300),
  seo_description: z.string().max(1000),
  canonical_url: z.string().max(2000).refine((v) => v.startsWith('https://'), 'canonical_must_be_https').nullable(),
  share_media_uuid: nullableUuid,
  is_noindex: z.boolean(),
  is_featured: z.boolean(),
  tag_uuids: z.array(z.string().regex(UUID_RE)).max(30),
  author_uuids: z.array(z.string().regex(UUID_RE)).max(10),
}).partial();
export type DataPatch = z.infer<typeof dataPatchSchema>;

export interface Issue {
  path: string;
  message: string;
}

export const emptyData = (): ItemData => ({
  title: '',
  slug: '',
  summary: '',
  fields: {},
  blocks: [],
  seo_title: '',
  seo_description: '',
  canonical_url: null,
  share_media_uuid: null,
  is_noindex: false,
  is_featured: false,
  tag_uuids: [],
  author_uuids: [],
});

/** Apply a patch to current data and validate against the kind. Unknown fields and disallowed blocks are errors. */
export function applyPatch(kind: string, current: ItemData, patch: DataPatch, extra: readonly string[] = []): { ok: true; data: ItemData } | { ok: false; issues: Issue[] } {
  const spec = kindSpec(kind);
  if (!spec) return { ok: false, issues: [{ path: 'kind', message: 'unknown_kind' }] };
  const issues: Issue[] = [];
  // Fields the collection no longer uses (config changed) are dropped on the next save instead of blocking it.
  const allowed = new Set(fieldsFor(kind, extra).map((f) => f.code));
  const kept = Object.fromEntries(Object.entries(current.fields).filter(([k]) => allowed.has(k)));
  const next: ItemData = { ...current, fields: kept };
  if (patch.title !== undefined) next.title = patch.title.trim();
  if (patch.summary !== undefined) next.summary = patch.summary.trim();
  if (patch.seo_title !== undefined) next.seo_title = patch.seo_title.trim();
  if (patch.seo_description !== undefined) next.seo_description = patch.seo_description.trim();
  if (patch.canonical_url !== undefined) next.canonical_url = patch.canonical_url;
  if (patch.share_media_uuid !== undefined) next.share_media_uuid = patch.share_media_uuid;
  if (patch.is_noindex !== undefined) next.is_noindex = patch.is_noindex;
  if (patch.is_featured !== undefined) next.is_featured = patch.is_featured;
  if (patch.tag_uuids !== undefined) next.tag_uuids = [...new Set(patch.tag_uuids)].sort();
  if (patch.author_uuids !== undefined) next.author_uuids = [...new Set(patch.author_uuids)];
  if (patch.slug !== undefined) {
    const s = kind === 'home' ? '' : patch.slug.trim().toLowerCase();
    if (kind !== 'home' && (!SLUG_RE.test(s) || s.length > 100)) issues.push({ path: 'slug', message: 'invalid_slug' });
    else next.slug = s;
  }
  if (patch.fields !== undefined) {
    const r = fieldsSchema(kind, extra).safeParse({ ...kept, ...patch.fields });
    if (r.success) next.fields = r.data;
    else r.error.issues.forEach((i) => issues.push({ path: `fields.${i.path.join('.')}`, message: i.code === 'unrecognized_keys' ? 'unknown_field' : i.message }));
  }
  if (patch.blocks !== undefined) {
    const r = parseBlocks(patch.blocks, spec.blocks);
    if (r.ok) next.blocks = r.blocks;
    else r.issues.forEach((i) => issues.push({ path: `blocks.${i.path}`, message: i.message }));
  }
  return issues.length ? { ok: false, issues } : { ok: true, data: next };
}

/** Media and snippet uuids an item's data points at. */
export function refsOf(kind: string, d: ItemData, extra: readonly string[] = []): { media: string[]; snippets: string[]; collections: string[] } {
  const media = new Set<string>(blockMedia(d.blocks));
  for (const code of mediaFieldCodes(kind, extra)) {
    const v = d.fields[code];
    if (typeof v === 'string' && v) media.add(v);
  }
  if (d.share_media_uuid) media.add(d.share_media_uuid);
  return { media: [...media], snippets: blockSnippets(d.blocks), collections: blockCollections(d.blocks) };
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** Where an item lives, for reference checks: its site and locale, and (entries) its collection and extra fields. */
export interface RefScope {
  site_key: number;
  locale_code: string;
  collection_key?: number | null;
  extra?: readonly string[];
}

/** Referenced rows must exist: media, snippets, listed collections (same site), tags (same collection) and authors. */
export async function checkRefs(db: D1Database, site: RefScope, kind: string, d: ItemData): Promise<Issue[]> {
  const issues: Issue[] = [];
  const { media, snippets, collections } = refsOf(kind, d, site.extra ?? []);
  const probe = async (sql: string, uuids: string[], extra: unknown[], code: string) => {
    for (let i = 0; i < uuids.length; i += 50) {
      const part = uuids.slice(i, i + 50);
      const r = await db.prepare(`${sql} IN (${placeholders(part.length)})`).bind(...extra, ...part).all<{ u: string }>();
      const found = new Set(r.results.map((x) => x.u));
      for (const u of part) if (!found.has(u)) issues.push({ path: u, message: code });
    }
  };
  if (media.length) await probe('SELECT media_uuid AS u FROM media WHERE deleted_at_utc IS NULL AND media_uuid', media, [], 'unknown_media');
  if (snippets.length) await probe('SELECT snippet_uuid AS u FROM snippet WHERE deleted_at_utc IS NULL AND site_key = ? AND snippet_uuid', snippets, [site.site_key], 'unknown_snippet');
  if (collections.length) await probe('SELECT collection_code AS u FROM collection WHERE deleted_at_utc IS NULL AND site_key = ? AND collection_code', collections, [site.site_key], 'unknown_collection');
  // Tags belong to one collection: only entries carry them, and only their own collection's.
  if (d.tag_uuids.length) await probe('SELECT tag_uuid AS u FROM tag WHERE deleted_at_utc IS NULL AND site_key = ? AND locale_code = ? AND collection_key IS ? AND collection_key IS NOT NULL AND tag_uuid', d.tag_uuids, [site.site_key, site.locale_code, site.collection_key ?? null], 'unknown_tag');
  if (d.author_uuids.length) await probe('SELECT author_uuid AS u FROM author WHERE deleted_at_utc IS NULL AND site_key = ? AND author_uuid', d.author_uuids, [site.site_key], 'unknown_author');
  return issues;
}

// ---------------------------------------------------------------------------------------------------------------
// Paths

export interface SiteLocale {
  locale_code: string;
  is_default: number;
}

export async function siteLocales(db: D1Database, siteKey: number): Promise<SiteLocale[]> {
  return (await db.prepare('SELECT locale_code, is_default FROM site_locale WHERE site_key = ? ORDER BY is_default DESC, sort_order, locale_code').bind(siteKey).all<SiteLocale>()).results;
}

export const localePrefix = (locales: SiteLocale[], code: string): string => (locales.find((l) => l.locale_code === code)?.is_default ? '' : `/${code}`);

/** Full path: home is the locale root; an entry is locale + collection prefix + slug; others hang under the parent's path. */
export function buildPath(kind: string, prefix: string, parentPath: string | null, slug: string, collectionPrefix: string | null = null): string {
  if (kind === 'home') return `${prefix}/`;
  if (kind === 'entry') {
    if (!collectionPrefix) throw new Error('buildPath: an entry needs its collection prefix');
    return `${prefix}${collectionPrefix}${slug}/`;
  }
  return `${parentPath ?? `${prefix}/`}${slug}/`;
}

export async function pathTaken(db: D1Database, siteKey: number, path: string, exceptKey: number | null): Promise<boolean> {
  const r = await db.prepare('SELECT 1 AS x FROM content_item WHERE site_key = ? AND path = ? AND deleted_at_utc IS NULL AND content_item_key IS NOT ?').bind(siteKey, path, exceptKey).first();
  return r !== null;
}

export interface SubItem {
  content_item_uuid: string;
  path: string;
  row_version: number;
}

/** Live descendants of an item (the item itself excluded). */
export async function descendants(db: D1Database, key: number): Promise<SubItem[]> {
  const r = await db
    .prepare(
      `WITH RECURSIVE d (k) AS (SELECT content_item_key FROM content_item WHERE parent_content_item_key = ? AND deleted_at_utc IS NULL
         UNION SELECT c.content_item_key FROM content_item c JOIN d ON c.parent_content_item_key = d.k WHERE c.deleted_at_utc IS NULL)
       SELECT i.content_item_uuid, i.path, i.row_version FROM content_item i JOIN d ON i.content_item_key = d.k ORDER BY length(i.path)`,
    )
    .bind(key)
    .all<SubItem>();
  return r.results;
}

// ---------------------------------------------------------------------------------------------------------------
// Link, where-used and search statements (all keyed by the item's uuid so they can sit in the same batch as an INSERT)

const keyOf = '(SELECT content_item_key FROM content_item WHERE content_item_uuid = ?)';

export function linkStmts(db: D1Database, uuid: string, d: Pick<ItemData, 'tag_uuids' | 'author_uuids'>): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM content_tag WHERE content_item_key = ${keyOf}`).bind(uuid),
    ...d.tag_uuids.map((t) => db.prepare(`INSERT INTO content_tag (content_item_key, tag_key) SELECT i.content_item_key, t.tag_key FROM content_item i, tag t WHERE i.content_item_uuid = ? AND t.tag_uuid = ?`).bind(uuid, t)),
    db.prepare(`DELETE FROM content_author WHERE content_item_key = ${keyOf}`).bind(uuid),
    ...d.author_uuids.map((a, n) => db.prepare(`INSERT INTO content_author (content_item_key, author_key, sort_order) SELECT i.content_item_key, a.author_key, ? FROM content_item i, author a WHERE i.content_item_uuid = ? AND a.author_uuid = ?`).bind(n, uuid, a)),
  ];
}

/** Rebuild media_usage and snippet_usage for an item from one or more data versions (live and pending draft). */
export function usageStmts(db: D1Database, uuid: string, kind: string, versions: ItemData[], extra: readonly string[] = []): D1PreparedStatement[] {
  const media = new Set<string>();
  const snippets = new Set<string>();
  for (const v of versions) {
    const r = refsOf(kind, v, extra);
    r.media.forEach((m) => media.add(m));
    r.snippets.forEach((s) => snippets.add(s));
  }
  return [
    db.prepare(`DELETE FROM media_usage WHERE content_item_key = ${keyOf}`).bind(uuid),
    ...[...media].map((m) => db.prepare(`INSERT OR IGNORE INTO media_usage (media_key, content_item_key, version_number) SELECT m.media_key, i.content_item_key, m.current_version FROM media m, content_item i WHERE m.media_uuid = ? AND i.content_item_uuid = ? AND m.deleted_at_utc IS NULL`).bind(m, uuid)),
    db.prepare(`DELETE FROM snippet_usage WHERE content_item_key = ${keyOf}`).bind(uuid),
    ...[...snippets].map((s) => db.prepare(`INSERT OR IGNORE INTO snippet_usage (snippet_key, content_item_key) SELECT s.snippet_key, i.content_item_key FROM snippet s, content_item i WHERE s.snippet_uuid = ? AND i.content_item_uuid = ? AND s.deleted_at_utc IS NULL`).bind(s, uuid)),
  ];
}

/** Replace (or, with `d` null, remove) the item's FTS row. rowid = content_item_key (0008_search.sql). */
export function searchStmts(db: D1Database, uuid: string, siteCode: string, locale: string, d: ItemData | null): D1PreparedStatement[] {
  const del = db.prepare(`DELETE FROM search_index WHERE rowid = ${keyOf}`).bind(uuid);
  if (!d) return [del];
  const body = blocksText(d.blocks);
  const extra = Object.values(d.fields).filter((v): v is string => typeof v === 'string' && v.length < 5000 && !/^[0-9a-f-]{36}$/.test(v));
  return [
    del,
    db
      .prepare(`INSERT INTO search_index (rowid, content_item_uuid, site_code, locale_code, title, summary, body) SELECT content_item_key, content_item_uuid, ?, ?, ?, ?, ? FROM content_item WHERE content_item_uuid = ?`)
      .bind(siteCode, locale, d.title, d.summary, [body, ...extra.map(plainText)].filter(Boolean).join('\n'), uuid),
  ];
}
