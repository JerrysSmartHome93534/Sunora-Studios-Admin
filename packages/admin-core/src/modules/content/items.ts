// Content items: list, create, get, autosave-friendly update, tree, move, copy, bulk actions.

import { positionBefore } from '@tpl/core/collections';
import { KIND_CODES, kindSpec, slugify } from '@tpl/core/kinds';
import { z } from 'zod';
import { paging, readBody, updateRow } from '../../data.ts';
import { itemChecks } from './checks.ts';
import {
  applyPatch,
  buildPath,
  canon,
  checkRefs,
  dataPatchSchema,
  descendants,
  effectiveData,
  emptyData,
  extraOf,
  isUuid,
  loadCollection,
  scopeOf,
  ITEM_SELECT,
  itemLinks,
  linkStmts,
  liveData,
  loadItem,
  localePrefix,
  pathTaken,
  pendingDraft,
  siteLocales,
  usageStmts,
  usesDraft,
  type DataPatch,
  type Issue,
  type ItemData,
  type ItemRow,
} from './model.ts';
import { audit, batch, hasLocale, isAssistant, humanOnly, json, jsonError, likeTerm, mod, newUuid, ok, placeholders, requireSite, type ContentDeps, type Ctx } from './util.ts';
import { itemPurgeTags } from './purge.ts';
import { purgeStmt } from './util.ts';
import { isTestActor } from '../../data.ts';
import { trashStmts } from './trashops.ts';

export const MAX_BULK = 50;
export const MAX_COPY_ITEMS = 100;
const version = z.number().int().min(1);

const invalid = (issues: Issue[]): Response => json({ ok: false, error: 'invalid', issues }, { status: 422 });

// ---------------------------------------------------------------------------------------------------------------
// Views

export async function itemView(c: Ctx, row: ItemRow): Promise<Record<string, unknown>> {
  const links = await itemLinks(c.db, row.content_item_key);
  const live = liveData(row, links);
  const draft = pendingDraft(row, links);
  const data = draft ?? live;
  const [pending, checks] = await Promise.all([
    c.db.prepare("SELECT 1 AS x FROM purge_job WHERE status_code IN ('pending', 'running') AND EXISTS (SELECT 1 FROM json_each(cache_tags_json) WHERE value = ?) LIMIT 1").bind(`item:${row.content_item_uuid}`).first(),
    itemChecks(c.db, row, data),
  ]);
  return {
    uuid: row.content_item_uuid,
    site: row.site_code,
    locale: row.locale_code,
    kind: row.content_kind_code,
    collection: row.collection_code,
    manual_position: row.manual_position,
    translation_uuid: row.translation_uuid,
    parent_uuid: row.parent_uuid,
    sort_order: row.sort_order,
    path: row.path,
    status: row.status_code,
    published_at: row.published_at_utc,
    first_published_at: row.first_published_at_utc,
    publish_at: row.publish_at_utc,
    unpublish_at: row.unpublish_at_utc,
    assistant_touched: row.assistant_touched === 1,
    has_pending_draft: draft !== null,
    cache_clearing: pending !== null,
    is_test: row.is_test === 1,
    row_version: row.row_version,
    modified_by: row.modified_by,
    modified_at: row.modified_at_utc,
    created_at: row.created_at_utc,
    deleted_at: row.deleted_at_utc,
    data,
    live,
    checks,
  };
}

const summaryCols = `i.content_item_key, i.content_item_uuid AS uuid, s.site_code AS site, i.locale_code AS locale, i.content_kind_code AS kind, col.collection_code AS collection, i.manual_position, i.fields_json, i.title, i.slug, i.path, i.status_code AS status,
  i.published_at_utc AS published_at, i.first_published_at_utc AS first_published_at, i.publish_at_utc AS publish_at, i.unpublish_at_utc AS unpublish_at, i.assistant_touched, i.draft_json IS NOT NULL AS has_pending_draft,
  i.is_featured, i.modified_by, i.modified_at_utc AS modified_at, i.row_version, p.content_item_uuid AS parent_uuid, i.translation_uuid`;
const summaryFrom = `FROM content_item i JOIN site_catalog s ON s.site_key = i.site_key LEFT JOIN content_item p ON p.content_item_key = i.parent_content_item_key
  LEFT JOIN collection col ON col.collection_key = i.collection_key`;

const shapeSummary = (r: Record<string, unknown>) => {
  const { content_item_key: _k, fields_json, ...rest } = r;
  // Live fields (year, event date, cover...) so collection lists can group, split and show thumbnails.
  return { ...rest, fields: parseFields(fields_json), assistant_touched: r.assistant_touched === 1, has_pending_draft: r.has_pending_draft === 1, is_featured: r.is_featured === 1 };
};

// ---------------------------------------------------------------------------------------------------------------
// Helpers

export async function parentPath(db: D1Database, parentKey: number | null): Promise<string | null> {
  if (parentKey === null) return null;
  return (await db.prepare('SELECT path FROM content_item WHERE content_item_key = ?').bind(parentKey).first<{ path: string }>())?.path ?? null;
}

const parseFields = (v: unknown): Record<string, unknown> => {
  try {
    const o: unknown = JSON.parse(String(v ?? '{}'));
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** Free slug under a parent (or in a collection): the base, then base-2, base-3 ... Null when 50 are taken. */
export async function freeSlug(db: D1Database, p: { siteKey: number; kind: string; prefix: string; parentPath: string | null; collectionPrefix?: string | null }, base: string): Promise<string | null> {
  for (let n = 1; n <= 50; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 95)}-${n}`;
    if (!(await pathTaken(db, p.siteKey, buildPath(p.kind, p.prefix, p.parentPath, slug, p.collectionPrefix ?? null), null))) return slug;
  }
  return null;
}

async function nextSort(db: D1Database, siteKey: number, locale: string, parentKey: number | null): Promise<number> {
  const r = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM content_item WHERE site_key = ? AND locale_code = ? AND parent_content_item_key IS ? AND deleted_at_utc IS NULL').bind(siteKey, locale, parentKey).first<{ n: number }>();
  return r?.n ?? 1;
}

/** End of a collection's drag order in one locale. */
async function nextPosition(db: D1Database, collectionKey: number, locale: string): Promise<number> {
  const r = await db.prepare('SELECT COALESCE(MAX(manual_position), 0) + 1 AS n FROM content_item WHERE collection_key = ? AND locale_code = ? AND deleted_at_utc IS NULL').bind(collectionKey, locale).first<{ n: number }>();
  return r?.n ?? 1;
}

export interface NewItem {
  uuid: string;
  siteKey: number;
  siteCode: string;
  locale: string;
  translationUuid: string;
  kind: string;
  parentUuid: string | null;
  sortOrder: number;
  path: string;
  data: ItemData;
  /** Entries: the collection, its drag position and extra field codes. */
  collectionKey?: number | null;
  manualPosition?: number | null;
  extra?: readonly string[];
}

/** INSERT + tag/author links + where-used rows for a new draft. Everything is keyed by uuid so a copy can chain parents in one batch. */
export function insertStmts(c: Ctx, n: NewItem): D1PreparedStatement[] {
  const d = n.data;
  return [
    c.db
      .prepare(
        `INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, parent_content_item_key, sort_order, slug, path, title, summary, fields_json, blocks_json,
           seo_title, seo_description, canonical_url, share_media_uuid, is_noindex, is_featured, assistant_touched, is_test, modified_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT content_item_key FROM content_item WHERE content_item_uuid = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(n.uuid, n.siteKey, n.locale, n.translationUuid, n.kind, n.collectionKey ?? null, n.manualPosition ?? null, n.parentUuid, n.sortOrder, d.slug, n.path, d.title, d.summary, JSON.stringify(d.fields), JSON.stringify(d.blocks), d.seo_title, d.seo_description, d.canonical_url, d.share_media_uuid, d.is_noindex ? 1 : 0, d.is_featured ? 1 : 0, isAssistant(c.actor) ? 1 : 0, isTestActor(c.actor) ? 1 : 0, c.actor),
    ...linkStmts(c.db, n.uuid, d),
    ...usageStmts(c.db, n.uuid, n.kind, [d], n.extra ?? []),
  ];
}

/** Statements that move a subtree's paths after its root path changed (children keep their relative path). */
export async function repathStmts(c: Ctx, row: Pick<ItemRow, 'content_item_key' | 'path'>, newPath: string): Promise<D1PreparedStatement[]> {
  if (newPath === row.path) return [];
  const subs = await descendants(c.db, row.content_item_key);
  return subs.filter((s) => s.path.startsWith(row.path)).map((s) => updateRow(c.db, 'content_item', 'content_item_uuid', s.content_item_uuid, s.row_version, { path: newPath + s.path.slice(row.path.length) }, c.actor));
}

const changedKeys = (a: ItemData, b: ItemData): string[] => (Object.keys(a) as (keyof ItemData)[]).filter((k) => canon(a[k]) !== canon(b[k]));

/**
 * Statements that save `next` over `current` (the item's effective data). A published item (or one with a pending draft)
 * stores the whole of `next` in draft_json, or clears it when it equals live; any other item is edited in place.
 * Returns a Response when the data cannot be saved (bad references, path taken).
 */
export async function saveStmts(c: Ctx, row: ItemRow, links: { tag_uuids: string[]; author_uuids: string[] }, current: ItemData, next: ItemData, expectedVersion = row.row_version, auditAction = 'content.update'): Promise<D1PreparedStatement[] | Response> {
  const refIssues = await checkRefs(c.db, scopeOf(row), row.content_kind_code, next);
  if (refIssues.length) return invalid(refIssues);
  const kind = row.content_kind_code;
  const live = liveData(row, links);
  const locales = await siteLocales(c.db, row.site_key);
  const pPath = await parentPath(c.db, row.parent_content_item_key);
  const newPath = buildPath(kind, localePrefix(locales, row.locale_code), pPath, next.slug, row.collection_prefix);
  if (next.slug !== current.slug && (await pathTaken(c.db, row.site_key, newPath, row.content_item_key))) return jsonError(409, 'path_taken');
  const assistant = isAssistant(c.actor) ? { assistant_touched: 1 } : {};
  const stmts: D1PreparedStatement[] = [];
  let versions: ItemData[];
  if (usesDraft(row)) {
    stmts.push(updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, expectedVersion, { draft_json: canon(next) === canon(live) ? null : next, ...assistant }, c.actor));
    versions = [live, next];
  } else {
    const set: Record<string, unknown> = {
      title: next.title,
      slug: next.slug,
      path: newPath,
      summary: next.summary,
      fields_json: next.fields,
      blocks_json: next.blocks,
      seo_title: next.seo_title,
      seo_description: next.seo_description,
      canonical_url: next.canonical_url,
      share_media_uuid: next.share_media_uuid,
      is_noindex: next.is_noindex,
      is_featured: next.is_featured,
      ...assistant,
    };
    stmts.push(updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, expectedVersion, set, c.actor));
    stmts.push(...(await repathStmts(c, row, newPath)));
    if (canon([current.tag_uuids, current.author_uuids]) !== canon([next.tag_uuids, next.author_uuids])) stmts.push(...linkStmts(c.db, row.content_item_uuid, next));
    versions = [next];
  }
  stmts.push(...usageStmts(c.db, row.content_item_uuid, kind, versions, extraOf(row)));
  stmts.push(audit(c, auditAction, 'content_item', row.content_item_uuid, { changed: changedKeys(current, next) }));
  return stmts;
}

// ---------------------------------------------------------------------------------------------------------------
// Routes

const createSchema = z.strictObject({
  site: z.string().min(1),
  locale: z.string().min(2),
  /** Optional when `collection` is given (then it is `entry`). */
  kind: z.string().min(1).optional(),
  collection: z.string().max(40).optional(),
  title: z.string().trim().min(1).max(300),
  slug: z.string().max(100).optional(),
  parent_uuid: z.string().nullable().optional(),
  data: dataPatchSchema.omit({ title: true, slug: true }).optional(),
});

const updateSchema = z.strictObject({ row_version: version, data: dataPatchSchema });

const positionSchema = z.strictObject({ row_version: version, before_uuid: z.string().nullable() });

const moveSchema = z.strictObject({ row_version: version, parent_uuid: z.string().nullable().optional(), before_uuid: z.string().nullable().optional() });

const copySchema = z.strictObject({ with_children: z.boolean().default(false), title: z.string().trim().min(1).max(300).optional() });

const bulkSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['tag', 'untag']), uuids: z.array(z.string()).min(1).max(MAX_BULK), tag_uuid: z.string() }),
  z.strictObject({ action: z.literal('trash'), items: z.array(z.strictObject({ uuid: z.string(), row_version: version })).min(1).max(MAX_BULK) }),
  z.strictObject({ action: z.literal('stage'), uuids: z.array(z.string()).min(1).max(MAX_BULK), stage_code: z.enum(['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled']) }),
]);

export function itemsModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const m = c.req.method;
      const [a, b] = segs;
      if (segs.length === 0) {
        if (m === 'GET') return list(c);
        if (m === 'POST') return create(c);
        return null;
      }
      if (a === 'tree' && segs.length === 1 && m === 'GET') return tree(c);
      if (a === 'bulk' && segs.length === 1 && m === 'POST') return bulk(c);
      if (!isUuid(a)) return null;
      if (segs.length === 1 && m === 'GET') return get(c, a);
      if (segs.length === 1 && m === 'PATCH') return update(c, a);
      if (b === 'move' && segs.length === 2 && m === 'POST') return move(c, a);
      if (b === 'copy' && segs.length === 2 && m === 'POST') return copy(c, a);
      if (b === 'position' && segs.length === 2 && m === 'POST') return reposition(c, a);
      return null;
    },
    deps,
  );
}

async function list(c: Ctx): Promise<Response> {
  const q = c.url.searchParams;
  const where = ['i.deleted_at_utc IS NULL'];
  const args: unknown[] = [];
  if (q.get('site')) {
    const s = await requireSite(c, q.get('site'));
    if (s instanceof Response) return s;
    where.push('i.site_key = ?');
    args.push(s.site_key);
  }
  if (q.get('locale')) {
    where.push('i.locale_code = ?');
    args.push(q.get('locale'));
  }
  const kind = q.get('kind');
  if (kind) {
    if (!KIND_CODES.includes(kind as never)) return jsonError(422, 'unknown_kind');
    where.push('i.content_kind_code = ?');
    args.push(kind);
  }
  const collection = q.get('collection');
  if (collection) {
    const col = await loadCollection(c.db, collection);
    if (!col) return jsonError(422, 'unknown_collection');
    where.push('i.collection_key = ?');
    args.push(col.collection_key);
  }
  // Curated lists come whole, in drag order (no cursor).
  const manual = q.get('order') === 'manual';
  if (manual && !collection) return jsonError(422, 'collection_required');
  const status = q.get('status');
  if (status) {
    if (status === 'pending') where.push('i.draft_json IS NOT NULL');
    else if (status === 'scheduled') where.push('(i.publish_at_utc IS NOT NULL OR i.unpublish_at_utc IS NOT NULL)');
    else if (['draft', 'published', 'unpublished'].includes(status)) {
      where.push('i.status_code = ?');
      args.push(status);
    } else return jsonError(422, 'unknown_status');
  }
  if (q.get('assistant') === '1') where.push('i.assistant_touched = 1');
  const tag = q.get('tag');
  if (tag) {
    if (!isUuid(tag)) return jsonError(422, 'invalid_tag');
    where.push('EXISTS (SELECT 1 FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE ct.content_item_key = i.content_item_key AND t.tag_uuid = ?)');
    args.push(tag);
  }
  const author = q.get('author');
  if (author) {
    if (!isUuid(author)) return jsonError(422, 'invalid_author');
    where.push('EXISTS (SELECT 1 FROM content_author ca JOIN author a ON a.author_key = ca.author_key WHERE ca.content_item_key = i.content_item_key AND a.author_uuid = ?)');
    args.push(author);
  }
  const term = q.get('q')?.trim();
  if (term) {
    const like = likeTerm(term);
    where.push("(i.title LIKE ? ESCAPE '\\' OR i.path LIKE ? ESCAPE '\\')");
    args.push(like, like);
  }
  const { limit, cursor } = paging(c.url, manual ? 500 : 200);
  if (manual) {
    const rows = (await c.db.prepare(`SELECT ${summaryCols} ${summaryFrom} WHERE ${where.join(' AND ')} ORDER BY i.manual_position IS NULL, i.manual_position, i.content_item_key LIMIT ?`).bind(...args, limit + 1).all<Record<string, unknown>>()).results;
    return ok({ items: rows.slice(0, limit).map(shapeSummary), next_cursor: null, truncated: rows.length > limit });
  }
  if (cursor !== null) {
    where.push('i.content_item_key < ?');
    args.push(cursor);
  }
  const rows = (await c.db.prepare(`SELECT ${summaryCols} ${summaryFrom} WHERE ${where.join(' AND ')} ORDER BY i.content_item_key DESC LIMIT ?`).bind(...args, limit + 1).all<Record<string, unknown>>()).results;
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  return ok({ items: page.map(shapeSummary), next_cursor: more ? String(page[page.length - 1]!.content_item_key) : null });
}

async function create(c: Ctx): Promise<Response> {
  const body = await readBody(c.req, createSchema);
  if (body instanceof Response) return body;
  const site = await requireSite(c, body.site);
  if (site instanceof Response) return site;
  const kind = body.kind ?? (body.collection ? 'entry' : '');
  const spec = kindSpec(kind);
  if (!spec) return jsonError(422, 'unknown_kind');
  if (!(await hasLocale(c.db, site.site_key, body.locale))) return jsonError(422, 'unknown_locale');
  // Entries go into a collection of the same site; no other kind has one.
  const col = body.collection ? await loadCollection(c.db, body.collection) : null;
  if (kind === 'entry' && !body.collection) return jsonError(422, 'collection_required');
  if (kind !== 'entry' && body.collection) return jsonError(422, 'collection_entries_only');
  if (body.collection && !col) return jsonError(422, 'unknown_collection');
  if (col && col.site_key !== site.site_key) return jsonError(422, 'collection_other_site');
  const extra = col ? extraOf({ collection_fields_json: col.fields_json }) : [];

  let parent: ItemRow | null = null;
  if (body.parent_uuid) {
    if (!isUuid(body.parent_uuid)) return jsonError(422, 'invalid_parent');
    parent = await loadItem(c.db, body.parent_uuid);
    if (!parent || parent.deleted_at_utc !== null) return jsonError(422, 'invalid_parent');
    if (parent.site_key !== site.site_key || parent.locale_code !== body.locale) return jsonError(422, 'parent_other_site_or_locale');
  }
  if (parent && (!spec.in_tree || !(spec.parents as readonly string[]).includes(parent.content_kind_code))) return jsonError(422, 'parent_kind_not_allowed');
  if (kind === 'home') {
    const home = await c.db.prepare("SELECT 1 AS x FROM content_item WHERE site_key = ? AND locale_code = ? AND content_kind_code = 'home' AND deleted_at_utc IS NULL").bind(site.site_key, body.locale).first();
    if (home) return jsonError(409, 'home_exists');
  }

  const locales = await siteLocales(c.db, site.site_key);
  const prefix = localePrefix(locales, body.locale);
  const pPath = parent?.path ?? null;
  const colPrefix = col?.path_prefix ?? null;
  let slug = kind === 'home' ? '' : (body.slug ?? '').trim().toLowerCase();
  if (kind !== 'home' && !slug) {
    const free = await freeSlug(c.db, { siteKey: site.site_key, kind, prefix, parentPath: pPath, collectionPrefix: colPrefix }, slugify(body.title));
    if (!free) return jsonError(409, 'path_taken');
    slug = free;
  }
  const r = applyPatch(kind, emptyData(), { ...body.data, title: body.title, slug }, extra);
  if (!r.ok) return invalid(r.issues);
  if (kind !== 'home' && !r.data.slug) return invalid([{ path: 'slug', message: 'invalid_slug' }]);
  const path = buildPath(kind, prefix, pPath, r.data.slug, colPrefix);
  if (await pathTaken(c.db, site.site_key, path, null)) return jsonError(409, 'path_taken');
  const refIssues = await checkRefs(c.db, { site_key: site.site_key, locale_code: body.locale, collection_key: col?.collection_key ?? null, extra }, kind, r.data);
  if (refIssues.length) return invalid(refIssues);

  const uuid = newUuid(c);
  const stmts = [
    ...insertStmts(c, {
      uuid,
      siteKey: site.site_key,
      siteCode: site.site_code,
      locale: body.locale,
      translationUuid: uuid,
      kind,
      parentUuid: parent?.content_item_uuid ?? null,
      sortOrder: await nextSort(c.db, site.site_key, body.locale, parent?.content_item_key ?? null),
      path,
      data: r.data,
      collectionKey: col?.collection_key ?? null,
      manualPosition: col ? await nextPosition(c.db, col.collection_key, body.locale) : null,
      extra,
    }),
    audit(c, 'content.create', 'content_item', uuid, { kind, collection: col?.collection_code ?? null, site: site.site_code, locale: body.locale }),
  ];
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ item: await itemView(c, (await loadItem(c.db, uuid))!) }, 201);
}

async function get(c: Ctx, uuid: string): Promise<Response> {
  const row = await loadItem(c.db, uuid);
  return row ? ok({ item: await itemView(c, row) }) : jsonError(404, 'not found');
}

async function update(c: Ctx, uuid: string): Promise<Response> {
  const body = await readBody(c.req, updateSchema);
  if (body instanceof Response) return body;
  const row = await loadItem(c.db, uuid);
  if (!row) return jsonError(404, 'not found');
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== body.row_version) return jsonError(409, 'stale_row_version');
  const links = await itemLinks(c.db, row.content_item_key);
  const current = effectiveData(row, links);
  const r = applyPatch(row.content_kind_code, current, body.data, extraOf(row));
  if (!r.ok) return invalid(r.issues);
  // Autosave: an unchanged payload writes nothing (no revision, no version bump).
  if (canon(r.data) === canon(current)) return ok({ changed: false, row_version: row.row_version, item: await itemView(c, row) });
  const stmts = await saveStmts(c, row, links, current, r.data);
  if (stmts instanceof Response) return stmts;
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ changed: true, item: await itemView(c, (await loadItem(c.db, uuid))!) });
}

// ---------------------------------------------------------------------------------------------------------------
// Tree

interface TreeNode {
  uuid: string;
  parent_uuid: string | null;
  kind: string;
  title: string;
  slug: string;
  path: string;
  status: string;
  sort_order: number;
  has_pending_draft: boolean;
  row_version: number;
  children: TreeNode[];
}

async function tree(c: Ctx): Promise<Response> {
  const site = await requireSite(c, c.url.searchParams.get('site'));
  if (site instanceof Response) return site;
  const locale = c.url.searchParams.get('locale');
  if (!locale) return jsonError(422, 'locale_required');
  const rows = (
    await c.db
      .prepare(
        `SELECT i.content_item_uuid AS uuid, p.content_item_uuid AS parent_uuid, i.content_kind_code AS kind, i.title, i.slug, i.path, i.status_code AS status, i.sort_order, i.draft_json IS NOT NULL AS pending, i.row_version
         FROM content_item i LEFT JOIN content_item p ON p.content_item_key = i.parent_content_item_key
         WHERE i.site_key = ? AND i.locale_code = ? AND i.collection_key IS NULL AND i.deleted_at_utc IS NULL ORDER BY i.sort_order, i.content_item_key LIMIT 3000`,
      )
      .bind(site.site_key, locale)
      .all<{ uuid: string; parent_uuid: string | null; kind: string; title: string; slug: string; path: string; status: string; sort_order: number; pending: number; row_version: number }>()
  ).results;
  const nodes = new Map<string, TreeNode>(rows.map((r) => [r.uuid, { uuid: r.uuid, parent_uuid: r.parent_uuid, kind: r.kind, title: r.title, slug: r.slug, path: r.path, status: r.status, sort_order: r.sort_order, has_pending_draft: r.pending === 1, row_version: r.row_version, children: [] }]));
  const roots: TreeNode[] = [];
  for (const n of nodes.values()) (n.parent_uuid && nodes.get(n.parent_uuid) ? nodes.get(n.parent_uuid)!.children : roots).push(n);
  return ok({ site: site.site_code, locale, tree: roots });
}

// ---------------------------------------------------------------------------------------------------------------
// Move / reorder

async function move(c: Ctx, uuid: string): Promise<Response> {
  const body = await readBody(c.req, moveSchema);
  if (body instanceof Response) return body;
  const row = await loadItem(c.db, uuid);
  if (!row) return jsonError(404, 'not found');
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== body.row_version) return jsonError(409, 'stale_row_version');
  if (row.content_kind_code === 'home') return jsonError(409, 'home_fixed');
  const spec = kindSpec(row.content_kind_code)!;

  let newParent: ItemRow | null = row.parent_content_item_key === null ? null : await c.db.prepare(`${ITEM_SELECT} WHERE i.content_item_key = ?`).bind(row.parent_content_item_key).first<ItemRow>();
  const parentChanges = body.parent_uuid !== undefined && body.parent_uuid !== row.parent_uuid;
  if (parentChanges) {
    if (!spec.in_tree) return jsonError(422, 'parent_kind_not_allowed');
    if (body.parent_uuid === null) newParent = null;
    else {
      if (!isUuid(body.parent_uuid)) return jsonError(422, 'invalid_parent');
      const p = await loadItem(c.db, body.parent_uuid);
      if (!p || p.deleted_at_utc !== null) return jsonError(422, 'invalid_parent');
      if (p.site_key !== row.site_key || p.locale_code !== row.locale_code) return jsonError(422, 'parent_other_site_or_locale');
      if (!(spec.parents as readonly string[]).includes(p.content_kind_code)) return jsonError(422, 'parent_kind_not_allowed');
      newParent = p;
    }
  }

  // Position among the new siblings: one REAL, the midpoint of its neighbours (a drag writes one row).
  const sibs = (
    await c.db
      .prepare('SELECT content_item_uuid AS uuid, sort_order FROM content_item WHERE site_key = ? AND locale_code = ? AND parent_content_item_key IS ? AND deleted_at_utc IS NULL AND content_item_key <> ? ORDER BY sort_order, content_item_key')
      .bind(row.site_key, row.locale_code, newParent?.content_item_key ?? null, row.content_item_key)
      .all<{ uuid: string; sort_order: number }>()
  ).results;
  let sort: number;
  if (body.before_uuid) {
    const i = sibs.findIndex((s) => s.uuid === body.before_uuid);
    if (i < 0) return jsonError(422, 'unknown_sibling');
    sort = i === 0 ? sibs[0]!.sort_order - 1 : (sibs[i - 1]!.sort_order + sibs[i]!.sort_order) / 2;
  } else sort = sibs.length ? sibs[sibs.length - 1]!.sort_order + 1 : 1;
  if (!parentChanges && sort === row.sort_order) return ok({ changed: false, item: await itemView(c, row) });

  const stmts: D1PreparedStatement[] = [];
  let structural = false;
  if (parentChanges) {
    const locales = await siteLocales(c.db, row.site_key);
    const newPath = buildPath(row.content_kind_code, localePrefix(locales, row.locale_code), newParent?.path ?? null, row.slug);
    if (await pathTaken(c.db, row.site_key, newPath, row.content_item_key)) return jsonError(409, 'path_taken');
    stmts.push(updateRow(c.db, 'content_item', 'content_item_uuid', uuid, row.row_version, { parent_content_item_key: newParent?.content_item_key ?? null, path: newPath, sort_order: sort }, c.actor));
    stmts.push(...(await repathStmts(c, row, newPath)));
    structural = newPath !== row.path;
  } else stmts.push(updateRow(c.db, 'content_item', 'content_item_uuid', uuid, row.row_version, { sort_order: sort }, c.actor));
  stmts.push(audit(c, 'content.move', 'content_item', uuid, { parent: newParent?.content_item_uuid ?? null, sort_order: sort }));
  if (row.status_code === 'published') {
    const tags = new Set(await itemPurgeTags(c.db, row, { structural }));
    if (row.parent_uuid) tags.add(`item:${row.parent_uuid}`);
    if (newParent) tags.add(`item:${newParent.content_item_uuid}`);
    stmts.push(purgeStmt(c, row.site_key, tags));
  }
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ changed: true, item: await itemView(c, (await loadItem(c.db, uuid))!) });
}

// ---------------------------------------------------------------------------------------------------------------
// Curated order: drop an entry before another one of its collection and locale (null = at the end). One row changes.
// Published entries purge their collection's lists (the order is visible on the site).

async function reposition(c: Ctx, uuid: string): Promise<Response> {
  const body = await readBody(c.req, positionSchema);
  if (body instanceof Response) return body;
  const row = await loadItem(c.db, uuid);
  if (!row) return jsonError(404, 'not found');
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== body.row_version) return jsonError(409, 'stale_row_version');
  if (row.collection_key === null) return jsonError(422, 'not_an_entry');
  if (body.before_uuid !== null && (!isUuid(body.before_uuid) || body.before_uuid === uuid)) return jsonError(422, 'unknown_sibling');
  const sibs = (
    await c.db
      .prepare('SELECT content_item_uuid AS uuid, manual_position FROM content_item WHERE collection_key = ? AND locale_code = ? AND deleted_at_utc IS NULL AND content_item_key <> ? ORDER BY manual_position IS NULL, manual_position, content_item_key')
      .bind(row.collection_key, row.locale_code, row.content_item_key)
      .all<{ uuid: string; manual_position: number | null }>()
  ).results;
  const pos = positionBefore(sibs, body.before_uuid);
  if (pos === null) return jsonError(422, 'unknown_sibling');
  if (pos === row.manual_position) return ok({ changed: false, item: await itemView(c, row) });
  const stmts: D1PreparedStatement[] = [
    updateRow(c.db, 'content_item', 'content_item_uuid', uuid, row.row_version, { manual_position: pos }, c.actor),
    audit(c, 'content.reorder', 'content_item', uuid, { collection: row.collection_code, before: body.before_uuid, position: pos }),
  ];
  if (row.status_code === 'published') stmts.push(purgeStmt(c, row.site_key, [`collection:${row.collection_code}`, `item:${uuid}`]));
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ changed: true, item: await itemView(c, (await loadItem(c.db, uuid))!) });
}

// ---------------------------------------------------------------------------------------------------------------
// Copy

async function copy(c: Ctx, uuid: string): Promise<Response> {
  const body = await readBody(c.req, copySchema);
  if (body instanceof Response) return body;
  const src = await loadItem(c.db, uuid);
  if (!src || src.deleted_at_utc !== null) return jsonError(404, 'not found');
  if (src.content_kind_code === 'home') return jsonError(409, 'home_not_copyable');
  const kind = src.content_kind_code;
  const locales = await siteLocales(c.db, src.site_key);
  const prefix = localePrefix(locales, src.locale_code);
  const pPath = await parentPath(c.db, src.parent_content_item_key);

  const base = `${src.slug.slice(0, 90)}-copy`;
  const slug = await freeSlug(c.db, { siteKey: src.site_key, kind, prefix, parentPath: pPath, collectionPrefix: src.collection_prefix }, base);
  if (!slug) return jsonError(409, 'path_taken');

  const subs: ItemRow[] = [];
  if (body.with_children) {
    const found = (
      await c.db
        .prepare(
          `WITH RECURSIVE d (k) AS (SELECT content_item_key FROM content_item WHERE parent_content_item_key = ? AND deleted_at_utc IS NULL
             UNION SELECT c.content_item_key FROM content_item c JOIN d ON c.parent_content_item_key = d.k WHERE c.deleted_at_utc IS NULL)
           ${ITEM_SELECT} JOIN d ON d.k = i.content_item_key ORDER BY length(i.path), i.sort_order`,
        )
        .bind(src.content_item_key)
        .all<ItemRow>()
    ).results;
    if (found.length + 1 > MAX_COPY_ITEMS) return jsonError(422, 'too_many_children');
    subs.push(...found);
  }

  const out: { uuid: string; title: string; path: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  const issues: Issue[] = [];
  const rootUuid = newUuid(c);
  const newPathOf = new Map<number, { uuid: string; path: string }>();
  const rootPath = buildPath(kind, prefix, pPath, slug, src.collection_prefix);
  newPathOf.set(src.content_item_key, { uuid: rootUuid, path: rootPath });

  for (const row of [src, ...subs]) {
    const isRoot = row === src;
    const parentMap = isRoot ? null : newPathOf.get(row.parent_content_item_key!);
    if (!isRoot && !parentMap) continue;
    const links = await itemLinks(c.db, row.content_item_key);
    const data = { ...effectiveData(row, links) };
    const copyUuid = isRoot ? rootUuid : newUuid(c);
    const path = isRoot ? rootPath : buildPath(row.content_kind_code, prefix, parentMap!.path, row.slug, row.collection_prefix);
    newPathOf.set(row.content_item_key, { uuid: copyUuid, path });
    if (isRoot) {
      data.slug = slug;
      data.title = (body.title ?? `${data.title} (copy)`).slice(0, 300);
    }
    issues.push(...(await checkRefs(c.db, scopeOf(row), row.content_kind_code, data)));
    stmts.push(
      ...insertStmts(c, {
        uuid: copyUuid,
        siteKey: row.site_key,
        siteCode: row.site_code,
        locale: row.locale_code,
        translationUuid: copyUuid,
        kind: row.content_kind_code,
        parentUuid: isRoot ? src.parent_uuid : parentMap!.uuid,
        sortOrder: isRoot ? await nextSort(c.db, row.site_key, row.locale_code, row.parent_content_item_key) : row.sort_order,
        path,
        data,
        collectionKey: row.collection_key,
        manualPosition: row.collection_key === null ? null : await nextPosition(c.db, row.collection_key, row.locale_code),
        extra: extraOf(row),
      }),
    );
    out.push({ uuid: copyUuid, title: data.title, path });
  }
  if (issues.length) return invalid(issues);
  stmts.push(audit(c, 'content.copy', 'content_item', rootUuid, { from: uuid, count: out.length }));
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ items: out }, 201);
}

// ---------------------------------------------------------------------------------------------------------------
// Bulk actions (one call = one batch; at most MAX_BULK items)

async function bulk(c: Ctx): Promise<Response> {
  const body = await readBody(c.req, bulkSchema);
  if (body instanceof Response) return body;
  const uuids = body.action === 'trash' ? body.items.map((i) => i.uuid) : body.uuids;
  if (uuids.some((u) => !isUuid(u)) || new Set(uuids).size !== uuids.length) return jsonError(422, 'invalid_uuids');
  const rows = (await c.db.prepare(`${ITEM_SELECT} WHERE i.content_item_uuid IN (${placeholders(uuids.length)})`).bind(...uuids).all<ItemRow>()).results;
  if (rows.length !== uuids.length) return jsonError(404, 'unknown_item');
  if (rows.some((r) => r.deleted_at_utc !== null)) return jsonError(409, 'in_trash');
  const byUuid = new Map(rows.map((r) => [r.content_item_uuid, r]));

  if (body.action === 'trash') {
    const denied = humanOnly(c);
    if (denied) return denied;
    const stmts: D1PreparedStatement[] = [];
    // Children first, so a parent in the same selection can leave too.
    const ordered = [...body.items].sort((a, b) => byUuid.get(b.uuid)!.path.length - byUuid.get(a.uuid)!.path.length);
    const selected = new Set(uuids);
    for (const it of ordered) {
      const row = byUuid.get(it.uuid)!;
      if (row.row_version !== it.row_version) return jsonError(409, 'stale_row_version');
      const kids = await c.db.prepare('SELECT content_item_uuid AS u FROM content_item WHERE parent_content_item_key = ? AND deleted_at_utc IS NULL').bind(row.content_item_key).all<{ u: string }>();
      if (kids.results.some((k) => !selected.has(k.u))) return json({ ok: false, error: 'has_children', uuid: it.uuid }, { status: 409 });
      stmts.push(...(await trashStmts(c, row, it.row_version)));
    }
    const res = await batch(c.db, stmts);
    if (res instanceof Response) return res;
    return ok({ trashed: uuids.length });
  }

  if (body.action === 'stage') {
    const cards = (await c.db.prepare(`SELECT b.board_card_uuid AS uuid, b.row_version, i.content_item_uuid AS item FROM board_cards b JOIN content_item i ON i.content_item_key = b.content_item_key WHERE b.deleted_at_utc IS NULL AND i.content_item_uuid IN (${placeholders(uuids.length)})`).bind(...uuids).all<{ uuid: string; row_version: number; item: string }>()).results;
    const top = (await c.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM board_cards WHERE stage_code = ? AND deleted_at_utc IS NULL').bind(body.stage_code).first<{ m: number }>())!.m;
    const stmts = cards.map((k, n) => updateRow(c.db, 'board_cards', 'board_card_uuid', k.uuid, k.row_version, { stage_code: body.stage_code, sort_order: top + n + 1 }, c.actor));
    stmts.push(audit(c, 'content.bulk_stage', null, null, { stage: body.stage_code, cards: cards.length }));
    const res = await batch(c.db, stmts);
    if (res instanceof Response) return res;
    const linked = new Set(cards.map((k) => k.item));
    return ok({ moved: cards.length, skipped: uuids.filter((u) => !linked.has(u)) });
  }

  // tag / untag: each item is saved through the normal path (draft or in place), so published items stay pending until Publish.
  if (!isUuid(body.tag_uuid)) return jsonError(422, 'invalid_uuids');
  const stmts: D1PreparedStatement[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const links = await itemLinks(c.db, row.content_item_key);
    const current = effectiveData(row, links);
    const has = current.tag_uuids.includes(body.tag_uuid);
    if ((body.action === 'tag') === has) {
      skipped.push(row.content_item_uuid);
      continue;
    }
    const next = { ...current, tag_uuids: (body.action === 'tag' ? [...current.tag_uuids, body.tag_uuid] : current.tag_uuids.filter((t) => t !== body.tag_uuid)).sort() };
    const s = await saveStmts(c, row, links, current, next);
    if (s instanceof Response) return s;
    stmts.push(...s);
  }
  if (stmts.length) {
    const res = await batch(c.db, stmts);
    if (res instanceof Response) return res;
  }
  return ok({ updated: uuids.length - skipped.length, skipped });
}

