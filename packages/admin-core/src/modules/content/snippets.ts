// Snippets: reusable blocks placed by reference. Editing one goes live at once (it is not a draft), so it is a human-only
// write that queues a purge of the `snippet:<uuid>` tag, which every page using the snippet carries.

import { BLOCK_TYPES, blockMedia, parseBlocks, type Block } from '@tpl/core/blocks';
import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { UUID_RE, isUuid, parseJson } from './model.ts';
import { queryVersion } from './taxonomy.ts';
import { audit, batch, hasLocale, humanOnly, json, jsonError, mod, newUuid, ok, placeholders, purgeStmt, requireSite, type ContentDeps, type Ctx } from './util.ts';

const NO_NESTING = BLOCK_TYPES.filter((t) => t !== 'snippet');
const create = z.strictObject({
  site: z.string(),
  locale: z.string(),
  display: z.string().trim().min(1).max(200),
  blocks: z.array(z.unknown()).max(100).default([]),
  translation_uuid: z.string().regex(UUID_RE).optional(),
});
const update = z.strictObject({ row_version: z.number().int().min(1), display: z.string().trim().min(1).max(200).optional(), blocks: z.array(z.unknown()).max(100).optional() });

interface SnippetRow {
  snippet_key: number;
  snippet_uuid: string;
  site_key: number;
  locale_code: string;
  translation_uuid: string;
  display: string;
  blocks_json: string;
  row_version: number;
  modified_by: string;
  modified_at_utc: string;
}
const shape = (r: SnippetRow, uses?: number) => ({ uuid: r.snippet_uuid, locale: r.locale_code, translation_uuid: r.translation_uuid, display: r.display, blocks: parseJson<Block[]>(r.blocks_json, []), row_version: r.row_version, modified_by: r.modified_by, modified_at: r.modified_at_utc, ...(uses === undefined ? {} : { uses }) });

const usageOf = async (c: Ctx, key: number) =>
  (
    await c.db
      .prepare(
        `SELECT i.content_item_uuid AS uuid, i.title, i.path, i.status_code AS status, i.content_kind_code AS kind, col.collection_code AS collection, i.locale_code AS locale
         FROM snippet_usage u JOIN content_item i ON i.content_item_key = u.content_item_key LEFT JOIN collection col ON col.collection_key = i.collection_key WHERE u.snippet_key = ? AND i.deleted_at_utc IS NULL ORDER BY i.title LIMIT 200`,
      )
      .bind(key)
      .all<{ uuid: string; title: string; path: string; status: string; kind: string; collection: string | null; locale: string }>()
  ).results;

async function mediaProblems(c: Ctx, blocks: Block[]): Promise<string[]> {
  const ids = blockMedia(blocks);
  if (!ids.length) return [];
  const found = new Set((await c.db.prepare(`SELECT media_uuid AS u FROM media WHERE deleted_at_utc IS NULL AND media_uuid IN (${placeholders(ids.length)})`).bind(...ids).all<{ u: string }>()).results.map((r) => r.u));
  return ids.filter((i) => !found.has(i));
}

export function snippetsModule(deps: ContentDeps = {}) {
  return mod(
    'snippets',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const locale = c.url.searchParams.get('locale');
        const rows = (
          await c.db
            .prepare(
              `SELECT s.*, (SELECT count(*) FROM snippet_usage u JOIN content_item i ON i.content_item_key = u.content_item_key WHERE u.snippet_key = s.snippet_key AND i.deleted_at_utc IS NULL) AS uses
               FROM snippet s WHERE s.site_key = ? AND s.deleted_at_utc IS NULL AND (? IS NULL OR s.locale_code = ?) ORDER BY s.display LIMIT 500`,
            )
            .bind(site.site_key, locale, locale)
            .all<SnippetRow & { uses: number }>()
        ).results;
        return ok({ snippets: rows.map((r) => shape(r, r.uses)) });
      }
      const denied = m === 'GET' ? null : humanOnly(c);
      if (denied) return denied;

      if (segs.length === 0 && m === 'POST') {
        const b = await readBody(c.req, create);
        if (b instanceof Response) return b;
        const site = await requireSite(c, b.site);
        if (site instanceof Response) return site;
        if (!(await hasLocale(c.db, site.site_key, b.locale))) return jsonError(422, 'unknown_locale');
        const parsed = parseBlocks(b.blocks, NO_NESTING);
        if (!parsed.ok) return json({ ok: false, error: 'invalid', issues: parsed.issues }, { status: 422 });
        const missing = await mediaProblems(c, parsed.blocks);
        if (missing.length) return json({ ok: false, error: 'invalid', issues: missing.map((u) => ({ path: u, message: 'unknown_media' })) }, { status: 422 });
        const uuid = newUuid(c);
        let group = uuid;
        if (b.translation_uuid) {
          const g = await c.db.prepare('SELECT site_key, locale_code FROM snippet WHERE translation_uuid = ? AND deleted_at_utc IS NULL').bind(b.translation_uuid).all<{ site_key: number; locale_code: string }>();
          if (!g.results.length || g.results.some((x) => x.site_key !== site.site_key)) return jsonError(422, 'unknown_translation');
          if (g.results.some((x) => x.locale_code === b.locale)) return jsonError(409, 'translation_exists');
          group = b.translation_uuid;
        }
        const res = await batch(c.db, [
          c.db.prepare('INSERT INTO snippet (snippet_uuid, site_key, locale_code, translation_uuid, display, blocks_json, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uuid, site.site_key, b.locale, group, b.display, JSON.stringify(parsed.blocks), c.actor),
          audit(c, 'snippet.create', 'snippet', uuid, { locale: b.locale }),
        ]);
        if (res instanceof Response) return res;
        return ok({ snippet: shape((await c.db.prepare('SELECT * FROM snippet WHERE snippet_uuid = ?').bind(uuid).first<SnippetRow>())!, 0) }, 201);
      }

      const [uuid, sub] = segs;
      if (!isUuid(uuid)) return null;
      const row = await c.db.prepare('SELECT * FROM snippet WHERE snippet_uuid = ? AND deleted_at_utc IS NULL').bind(uuid).first<SnippetRow>();
      if (!row) return jsonError(404, 'not found');
      const site = await c.db.prepare('SELECT site_code FROM site_catalog WHERE site_key = ?').bind(row.site_key).first<{ site_code: string }>();

      if (segs.length === 2 && sub === 'usage' && m === 'GET') return ok({ usage: await usageOf(c, row.snippet_key) });
      if (segs.length !== 1) return null;
      if (m === 'GET') return ok({ snippet: shape(row, (await usageOf(c, row.snippet_key)).length) });
      if (m === 'PATCH') {
        const b = await readBody(c.req, update);
        if (b instanceof Response) return b;
        const set: Record<string, unknown> = {};
        if (b.display !== undefined) set.display = b.display;
        if (b.blocks !== undefined) {
          const parsed = parseBlocks(b.blocks, NO_NESTING);
          if (!parsed.ok) return json({ ok: false, error: 'invalid', issues: parsed.issues }, { status: 422 });
          const missing = await mediaProblems(c, parsed.blocks);
          if (missing.length) return json({ ok: false, error: 'invalid', issues: missing.map((u) => ({ path: u, message: 'unknown_media' })) }, { status: 422 });
          set.blocks_json = parsed.blocks;
        }
        if (!Object.keys(set).length) return ok({ changed: false });
        const res = await batch(c.db, [updateRow(c.db, 'snippet', 'snippet_uuid', uuid, b.row_version, set, c.actor), audit(c, 'snippet.update', 'snippet', uuid, { changed: Object.keys(set) }), purgeStmt(c, row.site_key, [`snippet:${uuid}`])]);
        if (res instanceof Response) return res;
        return ok({ changed: true, row_version: b.row_version + 1, site: site?.site_code });
      }
      if (m === 'DELETE') {
        const v = queryVersion(c);
        if (v === null) return jsonError(422, 'row_version_required');
        const usage = await usageOf(c, row.snippet_key);
        if (usage.length) return json({ ok: false, error: 'in_use', usage: usage.slice(0, 20) }, { status: 409 });
        const res = await batch(c.db, [updateRow(c.db, 'snippet', 'snippet_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor), audit(c, 'snippet.delete', 'snippet', uuid, {}), purgeStmt(c, row.site_key, [`snippet:${uuid}`])]);
        if (res instanceof Response) return res;
        return ok({ deleted: true });
      }
      return null;
    },
    deps,
  );
}
