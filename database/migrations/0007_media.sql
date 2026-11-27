-- 0007 media: images and documents in R2 (resources.r2_media) under versioned keys `<media_uuid>/v<n>/<variant>.<ext>`
-- (DATA_RULES.md "Media keys"). Replacing a file bumps current_version by exactly one and records the new version in
-- media_version; old versions' R2 objects are removed (removed_at_utc) only when media_usage shows nothing uses them.

-- The library: one row per image or document. r2_key_prefix is derived, never written. alt_json / caption_json are
-- per locale ({"en": "...", "es": "..."}); media is shared across locales. variants_json:
-- [{code, width_px, height_px, mime_type, size_bytes}] for the current version.
CREATE TABLE media (
  media_key INTEGER PRIMARY KEY,
  media_uuid TEXT NOT NULL UNIQUE CHECK (length(media_uuid) = 36),
  current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version >= 1),
  r2_key_prefix TEXT GENERATED ALWAYS AS (media_uuid || '/v' || current_version || '/') VIRTUAL,
  is_document INTEGER NOT NULL DEFAULT 0 CHECK (is_document IN (0, 1)),
  mime_type TEXT NOT NULL CHECK (mime_type GLOB '[a-z]*/[a-z0-9.+-]*'),
  original_filename TEXT NOT NULL DEFAULT '' CHECK (length(original_filename) <= 255),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 104857600),
  width_px INTEGER CHECK (width_px IS NULL OR width_px BETWEEN 1 AND 30000),
  height_px INTEGER CHECK (height_px IS NULL OR height_px BETWEEN 1 AND 30000),
  alt_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(alt_json) AND json_type(alt_json) = 'object'),
  caption_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(caption_json) AND json_type(caption_json) = 'object'),
  credit TEXT NOT NULL DEFAULT '' CHECK (length(credit) <= 200),
  focal_x REAL NOT NULL DEFAULT 0.5 CHECK (focal_x BETWEEN 0 AND 1),
  focal_y REAL NOT NULL DEFAULT 0.5 CHECK (focal_y BETWEEN 0 AND 1),
  variants_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(variants_json) AND json_type(variants_json) = 'array'),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  CHECK (is_document = 1 OR mime_type GLOB 'image/*'),
  CHECK (is_document = 1 OR (width_px IS NOT NULL AND height_px IS NOT NULL))
) STRICT;
-- Media library grid: live items, newest first (also the library's filter by type).
CREATE INDEX media_live_newest ON media (is_document, media_key DESC) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER media_row_version AFTER UPDATE ON media BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE media SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE media_key = NEW.media_key;
END;
CREATE TRIGGER media_no_delete BEFORE DELETE ON media BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
-- Replace file: versions only step up by one.
CREATE TRIGGER media_version_step BEFORE UPDATE OF current_version ON media WHEN NEW.current_version IS NOT OLD.current_version + 1 AND NEW.current_version IS NOT OLD.current_version BEGIN
  SELECT RAISE(ABORT, 'media_version_step');
END;
CREATE TRIGGER media_after_insert AFTER INSERT ON media BEGIN
  INSERT INTO media_version (media_key, version_number, mime_type, original_filename, size_bytes, width_px, height_px, variants_json, created_by)
  VALUES (NEW.media_key, NEW.current_version, NEW.mime_type, NEW.original_filename, NEW.size_bytes, NEW.width_px, NEW.height_px, NEW.variants_json, NEW.modified_by);
END;
CREATE TRIGGER media_after_new_version AFTER UPDATE OF current_version ON media WHEN NEW.current_version = OLD.current_version + 1 BEGIN
  INSERT INTO media_version (media_key, version_number, mime_type, original_filename, size_bytes, width_px, height_px, variants_json, created_by)
  VALUES (NEW.media_key, NEW.current_version, NEW.mime_type, NEW.original_filename, NEW.size_bytes, NEW.width_px, NEW.height_px, NEW.variants_json, NEW.modified_by);
END;

-- Every file version ever uploaded (written by the media triggers). Append-only except removed_at_utc, set once when
-- the version's R2 objects are deleted.
CREATE TABLE media_version (
  media_version_key INTEGER PRIMARY KEY,
  media_key INTEGER NOT NULL REFERENCES media (media_key),
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  mime_type TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width_px INTEGER,
  height_px INTEGER,
  variants_json TEXT NOT NULL CHECK (json_valid(variants_json)),
  created_by TEXT NOT NULL,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  removed_at_utc TEXT,
  UNIQUE (media_key, version_number)
) STRICT;
CREATE TRIGGER media_version_no_delete BEFORE DELETE ON media_version BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER media_version_only_removed BEFORE UPDATE ON media_version
WHEN OLD.removed_at_utc IS NOT NULL OR NEW.removed_at_utc IS NULL
  OR NEW.media_key IS NOT OLD.media_key OR NEW.version_number IS NOT OLD.version_number OR NEW.mime_type IS NOT OLD.mime_type
  OR NEW.original_filename IS NOT OLD.original_filename OR NEW.size_bytes IS NOT OLD.size_bytes OR NEW.width_px IS NOT OLD.width_px
  OR NEW.height_px IS NOT OLD.height_px OR NEW.variants_json IS NOT OLD.variants_json OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_at_utc IS NOT OLD.created_at_utc
BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Where-used index: which items reference which media, rebuilt on every save of an item (DELETE + INSERT for it).
-- version_number = the version the item's saved data points at, so old versions are kept while referenced.
CREATE TABLE media_usage (
  media_key INTEGER NOT NULL REFERENCES media (media_key),
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  version_number INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (media_key, content_item_key)
) STRICT, WITHOUT ROWID;
-- Rebuild on save: DELETE FROM media_usage WHERE content_item_key = ?.
CREATE INDEX media_usage_item ON media_usage (content_item_key);
