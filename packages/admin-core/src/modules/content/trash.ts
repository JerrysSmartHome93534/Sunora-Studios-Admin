// Trash: list, trash (refused while live children exist), restore (refused when the old path is taken).

import { z } from 'zod';
import { paging, readBody } from '../../data.ts';
import { itemView } from './items.ts';
import { isUuid, loadItem } from './model.ts';
import { restoreStmts, trashStmts } from './trashops.ts';
import { batch, humanOnly, jsonError, mod, ok, requireSite, type ContentDeps } from './util.ts';
import { pathTaken } from './model.ts';

const body = z.strictObject({ row_version: z.number().int().min(1) });

export function trashModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const [a, b] = segs;
      if (a === 'trash' && segs.length === 1 && c.req.method === 'GET') {
        const where = ['i.deleted_at_utc IS NOT NULL'];
        const args: unknown[] = [];
        if (c.url.searchParams.get('site')) {
          const s = await requireSite(c, c.url.searchParams.get('site'));
          if (s instanceof Response) return s;
          where.push('i.site_key = ?');
          args.push(s.site_key);
        }
        if (c.url.searchParams.get('locale')) {
          where.push('i.locale_code = ?');
          args.push(c.url.searchParams.get('locale'));
        }
        const { limit, cursor } = paging(c.url);
        if (cursor !== null) {
          where.push('i.content_item_key < ?');
          args.push(cursor);
        }
        const rows = (
          await c.db
            .prepare(
              `SELECT i.content_item_key, i.content_item_uuid AS uuid, s.site_code AS site, i.locale_code AS locale, i.content_kind_code AS kind, col.collection_code AS collection, i.title, i.path, i.deleted_at_utc AS deleted_at, i.modified_by, i.row_version
               FROM content_item i JOIN site_catalog s ON s.site_key = i.site_key LEFT JOIN collection col ON col.collection_key = i.collection_key WHERE ${where.join(' AND ')} ORDER BY i.content_item_key DESC LIMIT ?`,
            )
            .bind(...args, limit + 1)
            .all<Record<string, unknown>>()
        ).results;
        const page = rows.slice(0, limit);
        return ok({ items: page.map(({ content_item_key: _k, ...r }) => r), next_cursor: rows.length > limit ? String(page[page.length - 1]!.content_item_key) : null });
      }
      if (segs.length !== 2 || c.req.method !== 'POST' || !isUuid(a) || (b !== 'trash' && b !== 'restore')) return null;
      const denied = humanOnly(c);
      if (denied) return denied;
      const input = await readBody(c.req, body);
      if (input instanceof Response) return input;
      const row = await loadItem(c.db, a);
      if (!row) return jsonError(404, 'not found');
      if (row.row_version !== input.row_version) return jsonError(409, 'stale_row_version');
      if (b === 'trash') {
        if (row.deleted_at_utc !== null) return jsonError(409, 'already_trashed');
        const kids = await c.db.prepare('SELECT count(*) AS n FROM content_item WHERE parent_content_item_key = ? AND deleted_at_utc IS NULL').bind(row.content_item_key).first<{ n: number }>();
        if (kids && kids.n > 0) return jsonError(409, 'has_children');
        const res = await batch(c.db, await trashStmts(c, row, input.row_version));
        if (res instanceof Response) return res;
      } else {
        if (row.deleted_at_utc === null) return jsonError(409, 'not_trashed');
        if (await pathTaken(c.db, row.site_key, row.path, row.content_item_key)) return jsonError(409, 'path_taken');
        const res = await batch(c.db, restoreStmts(c, row, input.row_version));
        if (res instanceof Response) return res;
      }
      return ok({ item: await itemView(c, (await loadItem(c.db, a))!) });
    },
    deps,
  );
}
