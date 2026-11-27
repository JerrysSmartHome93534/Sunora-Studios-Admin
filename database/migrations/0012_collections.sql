-- 0012 collections (standards/CONTENT_MODEL.md section 2, decided 2026-11-26): the kinds become home, page, landing
-- and entry. Posts, portfolio pieces, events, publications, talks... are all `entry` items in per-site collections
-- (site.config.jsonc collections[], upserted by tools/config-apply.mjs into the seed). Tags belong to one collection.
--
-- Enforced here: an entry has a collection on its own site and every other kind has none; an entry's path is the
-- locale prefix + the collection's path_prefix + its slug; one live collection per prefix and site; collection fields
-- come from the fixed menu; a prefix change moves every entry (the 0005 path trigger leaves a 301 for each published
-- one) and redirects the old index page; a tag and the entries carrying it share a collection.
--
-- Existing rows: each site's post / portfolio_piece / event items move into a collection made for them (blog,
-- portfolio, events at their old prefixes; code site_code_<name> when two sites need the same one). Fields are
-- renamed to the menu: cover_media -> cover_image, project_url and ticket_url -> external_url, starts_at ->
-- event_date, ends_at -> event_end (dates keep their day), address -> location. cover_credit and all_day have no
-- menu field and are dropped. Old revisions keep their snapshots as they were.

-- One list of entries on one site: blog, portfolio, publications... Mirrors site.config.jsonc collections[] (config
-- is the only editor; the admin reads it). fields_json: extra entry fields from the menu in packages/core/src/
-- collections.ts. sort_order: config order (admin menu order). Entries keep a manual_position for curated lists.
CREATE TABLE collection (
  collection_key INTEGER PRIMARY KEY,
  collection_uuid TEXT NOT NULL UNIQUE CHECK (length(collection_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  collection_code TEXT NOT NULL UNIQUE CHECK (collection_code GLOB '[a-z]*' AND collection_code NOT GLOB '*[^a-z0-9_]*' AND length(collection_code) <= 40),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  path_prefix TEXT NOT NULL CHECK (path_prefix GLOB '/?*/' AND path_prefix NOT GLOB '*//*' AND path_prefix NOT GLOB '*[^a-z0-9/-]*' AND length(path_prefix) <= 100),
  list_style TEXT NOT NULL CHECK (list_style IN ('feed', 'curated', 'by_year', 'grid')),
  show_dates INTEGER NOT NULL DEFAULT 1 CHECK (show_dates IN (0, 1)),
  has_feed INTEGER NOT NULL DEFAULT 0 CHECK (has_feed IN (0, 1)),
  page_size INTEGER NOT NULL DEFAULT 10 CHECK (page_size BETWEEN 1 AND 100),
  fields_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fields_json) AND json_type(fields_json) = 'array'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- Site Worker: resolve a request path to a collection index page; also one live collection per prefix and site.
CREATE UNIQUE INDEX collection_site_prefix ON collection (site_key, path_prefix) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER collection_row_version AFTER UPDATE ON collection BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE collection SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE collection_key = NEW.collection_key;
END;
CREATE TRIGGER collection_no_delete BEFORE DELETE ON collection BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER collection_fields_insert BEFORE INSERT ON collection BEGIN
  SELECT RAISE(ABORT, 'unknown_collection_field') WHERE EXISTS (SELECT 1 FROM json_each(NEW.fields_json) f WHERE f.type <> 'text' OR f.value NOT IN
    ('venue', 'year', 'event_name', 'event_date', 'event_end', 'location', 'external_url', 'slides_url', 'doi', 'client', 'role', 'cover_image'));
END;
CREATE TRIGGER collection_fields_update BEFORE UPDATE OF fields_json ON collection BEGIN
  SELECT RAISE(ABORT, 'unknown_collection_field') WHERE EXISTS (SELECT 1 FROM json_each(NEW.fields_json) f WHERE f.type <> 'text' OR f.value NOT IN
    ('venue', 'year', 'event_name', 'event_date', 'event_end', 'location', 'external_url', 'slides_url', 'doi', 'client', 'role', 'cover_image'));
END;
-- A collection with entries or tags stays on its site (their paths, tags and translations belong there).
CREATE TRIGGER collection_site_fixed BEFORE UPDATE OF site_key ON collection WHEN NEW.site_key IS NOT OLD.site_key BEGIN
  SELECT RAISE(ABORT, 'collection_has_entries') WHERE EXISTS (SELECT 1 FROM content_item i WHERE i.collection_key = OLD.collection_key)
    OR EXISTS (SELECT 1 FROM tag t WHERE t.collection_key = OLD.collection_key);
END;

-- The new kind. path_prefix moves from the kind to the collection (column dropped below).
INSERT INTO content_kind_catalog (content_kind_code, display, path_prefix, parent_kinds_json, is_listable, is_menu_allowed, jsonld_type, sort_order)
VALUES ('entry', 'Entry', NULL, '[]', 1, 1, 'CreativeWork', 3);

ALTER TABLE content_item ADD COLUMN collection_key INTEGER REFERENCES collection (collection_key);
-- Curated lists: drag order inside the collection and locale (REAL, so a drag writes one row: the midpoint).
ALTER TABLE content_item ADD COLUMN manual_position REAL;
ALTER TABLE tag ADD COLUMN collection_key INTEGER REFERENCES collection (collection_key);

-- Existing items: a collection per site and old kind. Code = the plain name when one site needs it, else site_code_name.
INSERT INTO collection (collection_uuid, site_key, collection_code, label, path_prefix, list_style, show_dates, has_feed, page_size, fields_json, sort_order, modified_by)
SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
    || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  x.site_key,
  CASE WHEN (SELECT count(DISTINCT y.site_key) FROM content_item y WHERE y.content_kind_code = x.kind) = 1 THEN x.name ELSE s.site_code || '_' || x.name END,
  x.label, x.prefix, x.style, x.dates, x.feed, x.size, x.fields, x.n, 'migration:0012'
FROM (
  SELECT DISTINCT i.site_key, i.content_kind_code AS kind, v.column2 AS name, v.column3 AS label, v.column4 AS prefix, v.column5 AS style,
    v.column6 AS dates, v.column7 AS feed, v.column8 AS size, v.column9 AS fields, v.column10 AS n
  FROM content_item i JOIN (VALUES
    ('post', 'blog', 'Blog', '/blog/', 'feed', 1, 1, 10, '["cover_image"]', 0),
    ('portfolio_piece', 'portfolio', 'Portfolio', '/portfolio/', 'grid', 0, 0, 12, '["cover_image","client","role","year","external_url"]', 1),
    ('event', 'events', 'Events', '/events/', 'by_year', 1, 0, 50, '["event_date","event_end","venue","location","external_url","cover_image"]', 2)
  ) v ON v.column1 = i.content_kind_code
) x JOIN site_catalog s ON s.site_key = x.site_key,
  (SELECT printf('%012x', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)) AS h);

-- Move the rows. The translation trigger compares kinds row by row, so it is off while a whole group changes.
DROP TRIGGER content_item_translation_update;
UPDATE content_item SET
  collection_key = (SELECT c.collection_key FROM collection c WHERE c.site_key = content_item.site_key AND c.modified_by = 'migration:0012'
    AND c.path_prefix = CASE content_item.content_kind_code WHEN 'post' THEN '/blog/' WHEN 'portfolio_piece' THEN '/portfolio/' ELSE '/events/' END),
  fields_json = (SELECT json_group_object(
      CASE f.key WHEN 'cover_media' THEN 'cover_image' WHEN 'cover_media_uuid' THEN 'cover_image' WHEN 'project_url' THEN 'external_url' WHEN 'ticket_url' THEN 'external_url'
        WHEN 'starts_at' THEN 'event_date' WHEN 'starts_at_utc' THEN 'event_date' WHEN 'ends_at' THEN 'event_end' WHEN 'address' THEN 'location' ELSE f.key END,
      CASE WHEN f.key IN ('starts_at', 'starts_at_utc', 'ends_at') THEN substr(f.value, 1, 10) ELSE f.value END)
    FROM json_each(content_item.fields_json) f
    WHERE f.key IN ('cover_media', 'cover_media_uuid', 'client', 'role', 'year', 'project_url', 'ticket_url', 'starts_at', 'starts_at_utc', 'ends_at', 'venue', 'address')),
  draft_json = CASE WHEN json_type(draft_json, '$.fields') = 'object' THEN json_set(draft_json, '$.fields', json((SELECT json_group_object(
      CASE f.key WHEN 'cover_media' THEN 'cover_image' WHEN 'cover_media_uuid' THEN 'cover_image' WHEN 'project_url' THEN 'external_url' WHEN 'ticket_url' THEN 'external_url'
        WHEN 'starts_at' THEN 'event_date' WHEN 'starts_at_utc' THEN 'event_date' WHEN 'ends_at' THEN 'event_end' WHEN 'address' THEN 'location' ELSE f.key END,
      CASE WHEN f.key IN ('starts_at', 'starts_at_utc', 'ends_at') THEN substr(f.value, 1, 10) ELSE f.value END)
    FROM json_each(content_item.draft_json, '$.fields') f
    WHERE f.key IN ('cover_media', 'cover_media_uuid', 'client', 'role', 'year', 'project_url', 'ticket_url', 'starts_at', 'starts_at_utc', 'ends_at', 'venue', 'address')))) ELSE draft_json END,
  manual_position = content_item_key,
  content_kind_code = 'entry',
  modified_by = 'migration:0012'
WHERE content_kind_code IN ('post', 'portfolio_piece', 'event');
CREATE TRIGGER content_item_translation_update BEFORE UPDATE OF translation_uuid, site_key, content_kind_code ON content_item BEGIN
  SELECT RAISE(ABORT, 'translation_group_mismatch') WHERE EXISTS (
    SELECT 1 FROM content_item t WHERE t.translation_uuid = NEW.translation_uuid AND t.content_item_key <> NEW.content_item_key
      AND t.deleted_at_utc IS NULL AND (t.site_key IS NOT NEW.site_key OR t.content_kind_code IS NOT NEW.content_kind_code));
END;

-- Existing tags join the collection most of their items are in, else the site's first collection.
UPDATE tag SET collection_key = COALESCE(
  (SELECT i.collection_key FROM content_tag ct JOIN content_item i ON i.content_item_key = ct.content_item_key
    WHERE ct.tag_key = tag.tag_key AND i.collection_key IS NOT NULL GROUP BY i.collection_key ORDER BY count(*) DESC, i.collection_key LIMIT 1),
  (SELECT c.collection_key FROM collection c WHERE c.site_key = tag.site_key ORDER BY c.sort_order, c.collection_key LIMIT 1));
-- Links between a tag and an item of another collection (or a page) no longer make sense.
DELETE FROM content_tag WHERE NOT EXISTS (SELECT 1 FROM content_item i, tag t WHERE i.content_item_key = content_tag.content_item_key
  AND t.tag_key = content_tag.tag_key AND i.collection_key IS t.collection_key);

-- Retire the old kinds (no rows use them now) and the kind-level prefix.
DROP TRIGGER content_kind_catalog_no_delete;
DELETE FROM content_kind_catalog WHERE content_kind_code IN ('post', 'portfolio_piece', 'event');
CREATE TRIGGER content_kind_catalog_no_delete BEFORE DELETE ON content_kind_catalog BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
UPDATE content_kind_catalog SET sort_order = CASE content_kind_code WHEN 'home' THEN 0 WHEN 'page' THEN 1 WHEN 'landing' THEN 2 ELSE 3 END;
ALTER TABLE content_kind_catalog DROP COLUMN path_prefix;

-- Collection lists (feed, by_year, grid): a collection's entries per locale, newest first.
CREATE INDEX content_item_collection ON content_item (collection_key, locale_code, published_at_utc DESC) WHERE collection_key IS NOT NULL AND deleted_at_utc IS NULL;
-- Curated lists and the reorder endpoint: a collection's entries per locale in drag order.
CREATE INDEX content_item_collection_manual ON content_item (collection_key, locale_code, manual_position) WHERE collection_key IS NOT NULL AND deleted_at_utc IS NULL;

-- Entry rules on insert: collection required (and only for entries), same site, path = locale + prefix + slug,
-- translations in one collection.
CREATE TRIGGER content_item_collection_insert BEFORE INSERT ON content_item BEGIN
  SELECT RAISE(ABORT, 'entry_needs_collection') WHERE NEW.content_kind_code = 'entry' AND NEW.collection_key IS NULL;
  SELECT RAISE(ABORT, 'collection_entries_only') WHERE NEW.content_kind_code <> 'entry' AND NEW.collection_key IS NOT NULL;
  SELECT RAISE(ABORT, 'collection_other_site') WHERE NEW.collection_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM collection c WHERE c.collection_key = NEW.collection_key AND c.site_key = NEW.site_key);
  SELECT RAISE(ABORT, 'entry_path_mismatch') WHERE NEW.collection_key IS NOT NULL AND NEW.path IS NOT (
    SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END || c.path_prefix || NEW.slug || '/'
    FROM collection c, site_locale l WHERE c.collection_key = NEW.collection_key AND l.site_key = NEW.site_key AND l.locale_code = NEW.locale_code);
  SELECT RAISE(ABORT, 'translation_group_mismatch') WHERE EXISTS (
    SELECT 1 FROM content_item t WHERE t.translation_uuid = NEW.translation_uuid AND t.deleted_at_utc IS NULL AND t.collection_key IS NOT NEW.collection_key);
END;
-- Same rules on update. A prefix change (collection_prefix_change) rewrites paths and passes this check.
CREATE TRIGGER content_item_collection_update BEFORE UPDATE OF content_kind_code, collection_key, site_key, locale_code, slug, path ON content_item BEGIN
  SELECT RAISE(ABORT, 'entry_needs_collection') WHERE NEW.content_kind_code = 'entry' AND NEW.collection_key IS NULL;
  SELECT RAISE(ABORT, 'collection_entries_only') WHERE NEW.content_kind_code <> 'entry' AND NEW.collection_key IS NOT NULL;
  SELECT RAISE(ABORT, 'collection_other_site') WHERE NEW.collection_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM collection c WHERE c.collection_key = NEW.collection_key AND c.site_key = NEW.site_key);
  SELECT RAISE(ABORT, 'entry_path_mismatch') WHERE NEW.collection_key IS NOT NULL AND NEW.path IS NOT (
    SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END || c.path_prefix || NEW.slug || '/'
    FROM collection c, site_locale l WHERE c.collection_key = NEW.collection_key AND l.site_key = NEW.site_key AND l.locale_code = NEW.locale_code);
  SELECT RAISE(ABORT, 'translation_group_mismatch') WHERE NEW.collection_key IS NOT OLD.collection_key AND EXISTS (
    SELECT 1 FROM content_item t WHERE t.translation_uuid = NEW.translation_uuid AND t.content_item_key <> NEW.content_item_key
      AND t.deleted_at_utc IS NULL AND t.collection_key IS NOT NEW.collection_key);
END;

-- A new prefix moves every entry of the collection (each published one gets its 301 from content_item_path_redirect)
-- and redirects the old index page in every locale of the site.
CREATE TRIGGER collection_prefix_change AFTER UPDATE OF path_prefix ON collection WHEN OLD.path_prefix IS NOT NEW.path_prefix BEGIN
  UPDATE content_item SET path = substr(path, 1, length(path) - length(OLD.path_prefix) - length(slug) - 1) || NEW.path_prefix || slug || '/', modified_by = NEW.modified_by
    WHERE collection_key = NEW.collection_key;
  UPDATE site_redirect SET deleted_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), modified_by = NEW.modified_by
    WHERE site_key = NEW.site_key AND deleted_at_utc IS NULL AND from_path IN (
      SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END || NEW.path_prefix FROM site_locale l WHERE l.site_key = NEW.site_key);
  INSERT INTO site_redirect (site_redirect_uuid, site_key, from_path, to_path_or_url, http_status, source_code, modified_by)
  SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    NEW.site_key, lp || OLD.path_prefix, lp || NEW.path_prefix, 301, 'auto', NEW.modified_by
  FROM (SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END AS lp FROM site_locale l WHERE l.site_key = NEW.site_key),
    (SELECT printf('%012x', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)) AS h)
  WHERE NOT EXISTS (SELECT 1 FROM site_redirect r WHERE r.site_key = NEW.site_key AND r.from_path = lp || OLD.path_prefix AND r.deleted_at_utc IS NULL);
END;

-- Tags: one collection each (on the tag's site), slugs unique per collection and locale.
DROP INDEX tag_site_slug;
-- Tag archive under a collection: resolve (collection, locale, slug); also one live tag per slug there.
CREATE UNIQUE INDEX tag_collection_slug ON tag (collection_key, locale_code, slug) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER tag_collection_insert BEFORE INSERT ON tag BEGIN
  SELECT RAISE(ABORT, 'tag_needs_collection') WHERE NEW.collection_key IS NULL;
  SELECT RAISE(ABORT, 'collection_other_site') WHERE NOT EXISTS (SELECT 1 FROM collection c WHERE c.collection_key = NEW.collection_key AND c.site_key = NEW.site_key);
END;
CREATE TRIGGER tag_collection_update BEFORE UPDATE OF collection_key, site_key ON tag BEGIN
  SELECT RAISE(ABORT, 'tag_needs_collection') WHERE NEW.collection_key IS NULL;
  SELECT RAISE(ABORT, 'collection_other_site') WHERE NOT EXISTS (SELECT 1 FROM collection c WHERE c.collection_key = NEW.collection_key AND c.site_key = NEW.site_key);
END;
-- An item carries only tags of its own collection.
CREATE TRIGGER content_tag_same_collection BEFORE INSERT ON content_tag BEGIN
  SELECT RAISE(ABORT, 'tag_other_collection') WHERE NOT EXISTS (SELECT 1 FROM content_item i, tag t
    WHERE i.content_item_key = NEW.content_item_key AND t.tag_key = NEW.tag_key AND i.collection_key IS NOT NULL AND i.collection_key = t.collection_key);
END;
