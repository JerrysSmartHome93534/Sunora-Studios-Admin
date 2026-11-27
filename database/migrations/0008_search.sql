-- 0008 search: visitor search over published content (CONTENT_MODEL.md section 11), D1 FTS5.
-- Rebuilt per item on publish and unpublish: DELETE FROM search_index WHERE rowid = <content_item_key>, then INSERT
-- with rowid = content_item_key. Queries filter site_code and locale_code after MATCH.
-- Caution: `wrangler d1 export` refuses databases holding virtual tables (Cloudflare D1 docs, verify before relying on
-- it): the backup job drops search_index before export and recreates + rebuilds it after. The table is derived data.

-- Published title, summary and body text per item and locale. Diacritics folded so "cafe" finds "café".
CREATE VIRTUAL TABLE search_index USING fts5 (
  content_item_uuid UNINDEXED,
  site_code UNINDEXED,
  locale_code UNINDEXED,
  title,
  summary,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
