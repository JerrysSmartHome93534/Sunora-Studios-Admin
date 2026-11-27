-- 0011 first published: the date an article is dated by (feeds, sitemaps, structured data, exports).
-- content_item.published_at_utc moves on every republish; first_published_at_utc is set once, on the first publish,
-- and never changes afterwards. Existing published rows are backfilled from published_at_utc.
ALTER TABLE content_item ADD COLUMN first_published_at_utc TEXT;
UPDATE content_item SET first_published_at_utc = published_at_utc WHERE published_at_utc IS NOT NULL AND first_published_at_utc IS NULL;
