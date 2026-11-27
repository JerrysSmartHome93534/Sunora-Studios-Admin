// Admin-side search over content, drafts included: FTS5 (published items, from search_index) first, then a LIKE
// fallback over titles, paths, summaries and pending drafts. Capped.

import { loadCollection } from './model.ts';
import { jsonError, likeTerm, mod, ok, requireSite, type ContentDeps } from './util.ts';

export const SEARCH_MAX = 50;

interface Hit {
  uuid: string;
  title: string;
  path: string;
  kind: string;
  collection: string | null;
  locale: string;
  site: string;
  status: string;
  source: 'index' | 'content';
  excerpt?: string;
}

const COLS = `i.content_item_uuid AS uuid, i.title, i.path, i.content_kind_code AS kind, col.collection_code AS collection, i.locale_code AS locale, s.site_code AS site, i.status_code AS status`;
const COL_JOIN = 'LEFT JOIN collection col ON col.collection_key = i.collection_key';

/** `"word" "word"*`: every word must match, the last as a prefix. Letters and digits only, so nothing can break the MATCH syntax. */
export function ftsQuery(q: string): string | null {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.slice(0, 6);
  return words?.length ? words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' ') : null;
}

export function searchModule(deps: ContentDeps = {}) {
  return mod(
    'search',
    async (c, segs) => {
      if (segs.length || c.req.method !== 'GET') return null;
      const q = (c.url.searchParams.get('q') ?? '').trim();
      if (q.length < 2) return jsonError(422, 'q_too_short');
      const limit = Math.min(SEARCH_MAX, Math.max(1, Number(c.url.searchParams.get('limit') ?? 20) || 20));
      let siteKey: number | null = null;
      if (c.url.searchParams.get('site')) {
        const s = await requireSite(c, c.url.searchParams.get('site'));
        if (s instanceof Response) return s;
        siteKey = s.site_key;
      }
      const locale = c.url.searchParams.get('locale');
      let colKey: number | null = null;
      const code = c.url.searchParams.get('collection');
      if (code) {
        const col = await loadCollection(c.db, code);
        if (!col) return jsonError(422, 'unknown_collection');
        colKey = col.collection_key;
      }
      const hits = new Map<string, Hit>();

      const fts = ftsQuery(q);
      if (fts) {
        try {
          const r = await c.db
            .prepare(
              `SELECT ${COLS}, snippet(search_index, 5, '[', ']', '…', 12) AS excerpt
               FROM search_index JOIN content_item i ON i.content_item_key = search_index.rowid JOIN site_catalog s ON s.site_key = i.site_key ${COL_JOIN}
               WHERE search_index MATCH ? AND i.deleted_at_utc IS NULL AND (? IS NULL OR i.site_key = ?) AND (? IS NULL OR i.locale_code = ?) AND (? IS NULL OR i.collection_key = ?) ORDER BY rank LIMIT ?`,
            )
            .bind(fts, siteKey, siteKey, locale, locale, colKey, colKey, limit)
            .all<Omit<Hit, 'source'>>();
          for (const h of r.results) hits.set(h.uuid, { ...h, source: 'index' });
        } catch (e) {
          console.warn('search: fts unavailable', e instanceof Error ? e.message : 'unknown');
        }
      }
      if (hits.size < limit) {
        const like = likeTerm(q);
        const r = await c.db
          .prepare(
            `SELECT ${COLS} FROM content_item i JOIN site_catalog s ON s.site_key = i.site_key ${COL_JOIN}
             WHERE i.deleted_at_utc IS NULL AND (? IS NULL OR i.site_key = ?) AND (? IS NULL OR i.locale_code = ?) AND (? IS NULL OR i.collection_key = ?)
               AND (i.title LIKE ? ESCAPE '\\' OR i.summary LIKE ? ESCAPE '\\' OR i.path LIKE ? ESCAPE '\\' OR i.draft_json LIKE ? ESCAPE '\\')
             ORDER BY i.modified_at_utc DESC LIMIT ?`,
          )
          .bind(siteKey, siteKey, locale, locale, colKey, colKey, like, like, like, like, limit)
          .all<Omit<Hit, 'source'>>();
        for (const h of r.results) if (hits.size < limit && !hits.has(h.uuid)) hits.set(h.uuid, { ...h, source: 'content' });
      }
      return ok({ q, results: [...hits.values()] });
    },
    deps,
  );
}
