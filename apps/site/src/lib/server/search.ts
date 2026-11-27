// Visitor search over the FTS5 index (standards/CONTENT_MODEL.md section 11): one site and locale, published items only.
import { escapeHtml } from '@tpl/core/sanitize';

export const SEARCH_MAX_Q = 100;
export const SEARCH_MAX_TERMS = 8;
export const SEARCH_MAX_RESULTS = 20;
const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';

/** Words of a query as a safe FTS5 expression: each term quoted, the last one a prefix. Null when nothing searchable is left. */
export function ftsQuery(q: string): string | null {
  const terms = (q.slice(0, SEARCH_MAX_Q).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, SEARCH_MAX_TERMS);
  if (!terms.length) return null;
  return terms.map((t, i) => `"${t}"${i === terms.length - 1 ? '*' : ''}`).join(' ');
}

export interface SearchHit {
  uuid: string;
  title: string;
  path: string;
  /** HTML: escaped text with <mark> around the matches. */
  excerpt: string;
}

export const highlight = (raw: string): string => escapeHtml(raw).replaceAll(MARK_OPEN, '<mark>').replaceAll(MARK_CLOSE, '</mark>');

export async function searchSite(db: D1Database, siteCode: string, locale: string, q: string, limit = SEARCH_MAX_RESULTS): Promise<SearchHit[]> {
  const fts = ftsQuery(q);
  if (!fts) return [];
  const r = await db
    .prepare(
      `SELECT s.content_item_uuid AS uuid, i.title AS title, i.path AS path, snippet(search_index, 5, ?, ?, '…', 24) AS excerpt, snippet(search_index, 4, ?, ?, '…', 24) AS summary_excerpt
         FROM search_index s JOIN content_item i ON i.content_item_uuid = s.content_item_uuid
        WHERE search_index MATCH ? AND s.site_code = ? AND s.locale_code = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL AND i.is_noindex = 0
        ORDER BY rank LIMIT ?`,
    )
    .bind(MARK_OPEN, MARK_CLOSE, MARK_OPEN, MARK_CLOSE, fts, siteCode, locale, Math.min(limit, SEARCH_MAX_RESULTS))
    .all<{ uuid: string; title: string; path: string; excerpt: string; summary_excerpt: string }>();
  return r.results.map((h) => ({ uuid: h.uuid, title: h.title, path: h.path, excerpt: highlight(h.excerpt.includes(MARK_OPEN) || !h.summary_excerpt ? h.excerpt : h.summary_excerpt) }));
}
