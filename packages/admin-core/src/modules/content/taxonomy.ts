// Tags (per collection and locale: a tag belongs to one collection, migration 0012) and authors (per site). Editing
// either changes archive pages and bylines, so each write queues a purge of the site (and locale and collection, for tags).

import { slugify, SLUG_RE } from '@tpl/core/kinds';
import { safeUrl } from '@tpl/core/sanitize';
import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { UUID_RE, isUuid, loadCollection, parseJson } from './model.ts';
import { audit, batch, hasLocale, humanOnly, jsonError, mod, newUuid, ok, purgeStmt, requireSite, siteTags, type ContentDeps, type Ctx } from './util.ts';

const slug = z.string().min(1).max(100).refine((s) => SLUG_RE.test(s), 'invalid_slug');
const version = z.number().int().min(1);

/** DELETE carries the version in the query string. */
export function queryVersion(c: Ctx): number | null {
  const v = c.url.searchParams.get('row_version');
  return v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

const tagCreate = z.strictObject({ site: z.string(), collection: z.string().min(1).max(40), locale: z.string(), display: z.string().trim().min(1).max(100), slug: slug.optional(), description: z.string().max(1000).default('') });
const tagUpdate = z.strictObject({ row_version: version, display: z.string().trim().min(1).max(100).optional(), slug: slug.optional(), description: z.string().max(1000).optional() });

export function tagsModule(deps: ContentDeps = {}) {
  return mod(
    'tags',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const locale = c.url.searchParams.get('locale');
        const code = c.url.searchParams.get('collection');
        const col = code ? await loadCollection(c.db, code) : null;
        if (code && (!col || col.site_key !== site.site_key)) return jsonError(422, 'unknown_collection');
        const colKey = col?.collection_key ?? null;
        const rows = (
          await c.db
            .prepare(
              `SELECT t.tag_uuid AS uuid, col.collection_code AS collection, t.locale_code AS locale, t.slug, t.display, t.description, t.row_version,
                 (SELECT count(*) FROM content_tag ct JOIN content_item i ON i.content_item_key = ct.content_item_key WHERE ct.tag_key = t.tag_key AND i.deleted_at_utc IS NULL) AS uses
               FROM tag t LEFT JOIN collection col ON col.collection_key = t.collection_key
               WHERE t.site_key = ? AND t.deleted_at_utc IS NULL AND (? IS NULL OR t.locale_code = ?) AND (? IS NULL OR t.collection_key = ?) ORDER BY t.display LIMIT 500`,
            )
            .bind(site.site_key, locale, locale, colKey, colKey)
            .all()
        ).results;
        return ok({ tags: rows });
      }
      const denied = m === 'GET' ? null : humanOnly(c);
      if (denied) return denied;
      if (segs.length === 0 && m === 'POST') {
        const b = await readBody(c.req, tagCreate);
        if (b instanceof Response) return b;
        const site = await requireSite(c, b.site);
        if (site instanceof Response) return site;
        if (!(await hasLocale(c.db, site.site_key, b.locale))) return jsonError(422, 'unknown_locale');
        const col = await loadCollection(c.db, b.collection);
        if (!col) return jsonError(422, 'unknown_collection');
        if (col.site_key !== site.site_key) return jsonError(422, 'collection_other_site');
        const s = b.slug ?? slugify(b.display);
        if (await c.db.prepare('SELECT 1 AS x FROM tag WHERE collection_key = ? AND locale_code = ? AND slug = ? AND deleted_at_utc IS NULL').bind(col.collection_key, b.locale, s).first()) return jsonError(409, 'slug_taken');
        const uuid = newUuid(c);
        const res = await batch(c.db, [
          c.db.prepare('INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display, description, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(uuid, site.site_key, col.collection_key, b.locale, s, b.display, b.description, c.actor),
          audit(c, 'tag.create', 'tag', uuid, { slug: s, collection: col.collection_code }),
        ]);
        if (res instanceof Response) return res;
        return ok({ tag: { uuid, collection: col.collection_code, locale: b.locale, slug: s, display: b.display, description: b.description, row_version: 1 } }, 201);
      }
      const [uuid] = segs;
      if (segs.length !== 1 || !isUuid(uuid)) return null;
      const row = await c.db
        .prepare('SELECT t.tag_key, t.site_key, t.collection_key, t.locale_code, t.slug, t.row_version, s.site_code, col.collection_code FROM tag t JOIN site_catalog s ON s.site_key = t.site_key LEFT JOIN collection col ON col.collection_key = t.collection_key WHERE t.tag_uuid = ? AND t.deleted_at_utc IS NULL')
        .bind(uuid)
        .first<{ tag_key: number; site_key: number; collection_key: number | null; locale_code: string; slug: string; row_version: number; site_code: string; collection_code: string | null }>();
      if (!row) return jsonError(404, 'not found');
      if (m === 'PATCH') {
        const b = await readBody(c.req, tagUpdate);
        if (b instanceof Response) return b;
        const set: Record<string, unknown> = {};
        if (b.display !== undefined) set.display = b.display;
        if (b.description !== undefined) set.description = b.description;
        if (b.slug !== undefined && b.slug !== row.slug) {
          if (await c.db.prepare('SELECT 1 AS x FROM tag WHERE collection_key IS ? AND locale_code = ? AND slug = ? AND deleted_at_utc IS NULL').bind(row.collection_key, row.locale_code, b.slug).first()) return jsonError(409, 'slug_taken');
          set.slug = b.slug;
        }
        if (!Object.keys(set).length) return ok({ changed: false });
        const res = await batch(c.db, [updateRow(c.db, 'tag', 'tag_uuid', uuid, b.row_version, set, c.actor), audit(c, 'tag.update', 'tag', uuid, { changed: Object.keys(set) }), purgeStmt(c, row.site_key, [...siteTags(row.site_code, row.locale_code), ...(row.collection_code ? [`collection:${row.collection_code}`] : [])])]);
        if (res instanceof Response) return res;
        return ok({ changed: true, row_version: b.row_version + 1 });
      }
      if (m === 'DELETE') {
        const v = queryVersion(c);
        if (v === null) return jsonError(422, 'row_version_required');
        const res = await batch(c.db, [
          updateRow(c.db, 'tag', 'tag_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor),
          c.db.prepare('DELETE FROM content_tag WHERE tag_key = ?').bind(row.tag_key),
          audit(c, 'tag.delete', 'tag', uuid, {}),
          purgeStmt(c, row.site_key, [...siteTags(row.site_code, row.locale_code), ...(row.collection_code ? [`collection:${row.collection_code}`] : [])]),
        ]);
        if (res instanceof Response) return res;
        return ok({ deleted: true });
      }
      return null;
    },
    deps,
  );
}

const link = z.strictObject({ label: z.string().min(1).max(100), url: z.string().max(2000).refine((u) => safeUrl(u) !== '' && !u.startsWith('/'), 'unsafe_url') });
const authorCreate = z.strictObject({
  site: z.string(),
  display_name: z.string().trim().min(1).max(200),
  slug: slug.optional(),
  bio: z.record(z.string(), z.string().max(2000)).default({}),
  avatar_media_uuid: z.string().regex(UUID_RE).nullable().default(null),
  links: z.array(link).max(20).default([]),
});
const authorUpdate = z.strictObject({
  row_version: version,
  display_name: z.string().trim().min(1).max(200).optional(),
  slug: slug.optional(),
  bio: z.record(z.string(), z.string().max(2000)).optional(),
  avatar_media_uuid: z.string().regex(UUID_RE).nullable().optional(),
  links: z.array(link).max(20).optional(),
});

interface AuthorRow {
  author_key: number;
  author_uuid: string;
  site_key: number;
  slug: string;
  display_name: string;
  bio_json: string;
  avatar_media_uuid: string | null;
  links_json: string;
  row_version: number;
  site_code: string;
}
const shapeAuthor = (r: AuthorRow) => ({ uuid: r.author_uuid, slug: r.slug, display_name: r.display_name, bio: parseJson(r.bio_json, {}), avatar_media_uuid: r.avatar_media_uuid, links: parseJson(r.links_json, []), row_version: r.row_version });
const AUTHOR_SELECT = 'SELECT a.*, s.site_code FROM author a JOIN site_catalog s ON s.site_key = a.site_key';

async function mediaExists(c: Ctx, uuid: string | null | undefined): Promise<boolean> {
  return !uuid || (await c.db.prepare('SELECT 1 AS x FROM media WHERE media_uuid = ? AND deleted_at_utc IS NULL').bind(uuid).first()) !== null;
}

export function authorsModule(deps: ContentDeps = {}) {
  return mod(
    'authors',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const rows = (await c.db.prepare(`${AUTHOR_SELECT} WHERE a.site_key = ? AND a.deleted_at_utc IS NULL ORDER BY a.display_name LIMIT 500`).bind(site.site_key).all<AuthorRow>()).results;
        return ok({ authors: rows.map(shapeAuthor) });
      }
      const denied = m === 'GET' ? null : humanOnly(c);
      if (denied) return denied;
      if (segs.length === 0 && m === 'POST') {
        const b = await readBody(c.req, authorCreate);
        if (b instanceof Response) return b;
        const site = await requireSite(c, b.site);
        if (site instanceof Response) return site;
        if (!(await mediaExists(c, b.avatar_media_uuid))) return jsonError(422, 'unknown_media');
        const s = b.slug ?? slugify(b.display_name);
        if (await c.db.prepare('SELECT 1 AS x FROM author WHERE site_key = ? AND slug = ? AND deleted_at_utc IS NULL').bind(site.site_key, s).first()) return jsonError(409, 'slug_taken');
        const uuid = newUuid(c);
        const res = await batch(c.db, [
          c.db.prepare('INSERT INTO author (author_uuid, site_key, slug, display_name, bio_json, avatar_media_uuid, links_json, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(uuid, site.site_key, s, b.display_name, JSON.stringify(b.bio), b.avatar_media_uuid, JSON.stringify(b.links), c.actor),
          audit(c, 'author.create', 'author', uuid, { slug: s }),
        ]);
        if (res instanceof Response) return res;
        return ok({ author: shapeAuthor((await c.db.prepare(`${AUTHOR_SELECT} WHERE a.author_uuid = ?`).bind(uuid).first<AuthorRow>())!) }, 201);
      }
      const [uuid] = segs;
      if (segs.length !== 1 || !isUuid(uuid)) return null;
      const row = await c.db.prepare(`${AUTHOR_SELECT} WHERE a.author_uuid = ? AND a.deleted_at_utc IS NULL`).bind(uuid).first<AuthorRow>();
      if (!row) return jsonError(404, 'not found');
      if (m === 'GET') return ok({ author: shapeAuthor(row) });
      if (m === 'PATCH') {
        const b = await readBody(c.req, authorUpdate);
        if (b instanceof Response) return b;
        const set: Record<string, unknown> = {};
        if (b.display_name !== undefined) set.display_name = b.display_name;
        if (b.bio !== undefined) set.bio_json = b.bio;
        if (b.links !== undefined) set.links_json = b.links;
        if (b.avatar_media_uuid !== undefined) {
          if (!(await mediaExists(c, b.avatar_media_uuid))) return jsonError(422, 'unknown_media');
          set.avatar_media_uuid = b.avatar_media_uuid;
        }
        if (b.slug !== undefined && b.slug !== row.slug) {
          if (await c.db.prepare('SELECT 1 AS x FROM author WHERE site_key = ? AND slug = ? AND deleted_at_utc IS NULL').bind(row.site_key, b.slug).first()) return jsonError(409, 'slug_taken');
          set.slug = b.slug;
        }
        if (!Object.keys(set).length) return ok({ changed: false });
        const res = await batch(c.db, [updateRow(c.db, 'author', 'author_uuid', uuid, b.row_version, set, c.actor), audit(c, 'author.update', 'author', uuid, { changed: Object.keys(set) }), purgeStmt(c, row.site_key, siteTags(row.site_code))]);
        if (res instanceof Response) return res;
        return ok({ changed: true, row_version: b.row_version + 1 });
      }
      if (m === 'DELETE') {
        const v = queryVersion(c);
        if (v === null) return jsonError(422, 'row_version_required');
        const res = await batch(c.db, [
          updateRow(c.db, 'author', 'author_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor),
          c.db.prepare('DELETE FROM content_author WHERE author_key = ?').bind(row.author_key),
          audit(c, 'author.delete', 'author', uuid, {}),
          purgeStmt(c, row.site_key, siteTags(row.site_code)),
        ]);
        if (res instanceof Response) return res;
        return ok({ deleted: true });
      }
      return null;
    },
    deps,
  );
}
