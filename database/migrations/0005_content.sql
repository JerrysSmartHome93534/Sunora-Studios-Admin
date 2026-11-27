-- 0005 content (standards/CONTENT_MODEL.md): kinds, one content_item table for every kind, its revision log,
-- the content board, snippets, tags, authors, menus and preview tokens.
--
-- Rules enforced here: row_version + no hard delete on every editable table (see 0001), content_item_log is
-- append-only and gets a full snapshot on every insert and update, a published path change inserts a 301,
-- tree rules (parent on the same site and locale, no cycles, no trash while children live, one home per site and
-- locale), one row per locale in a translation group, slug and path format CHECKs.

-- Content types. Specs live in code (packages/core/src/kinds.ts); this mirror lets SQL enforce FKs and lets
-- reports name kinds. parent_kinds_json: kinds allowed as parent ([] = top level only).
CREATE TABLE content_kind_catalog (
  content_kind_key INTEGER PRIMARY KEY,
  content_kind_code TEXT NOT NULL UNIQUE CHECK (content_kind_code <> '' AND content_kind_code NOT GLOB '*[^a-z0-9_]*'),
  display TEXT NOT NULL,
  path_prefix TEXT CHECK (path_prefix IS NULL OR (path_prefix GLOB '/*/' AND path_prefix NOT GLOB '*//*')),
  parent_kinds_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(parent_kinds_json) AND json_type(parent_kinds_json) = 'array'),
  is_listable INTEGER NOT NULL DEFAULT 0 CHECK (is_listable IN (0, 1)),
  is_menu_allowed INTEGER NOT NULL DEFAULT 1 CHECK (is_menu_allowed IN (0, 1)),
  jsonld_type TEXT NOT NULL DEFAULT 'WebPage',
  sort_order INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TRIGGER content_kind_catalog_no_delete BEFORE DELETE ON content_kind_catalog BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
INSERT INTO content_kind_catalog (content_kind_code, display, path_prefix, parent_kinds_json, is_listable, is_menu_allowed, jsonld_type, sort_order) VALUES
  ('home', 'Home', NULL, '[]', 0, 1, 'WebPage', 0),
  ('page', 'Page', NULL, '["home","page","landing"]', 0, 1, 'WebPage', 1),
  ('post', 'Post', '/blog/', '[]', 1, 0, 'BlogPosting', 2),
  ('portfolio_piece', 'Portfolio piece', '/portfolio/', '[]', 1, 1, 'CreativeWork', 3),
  ('event', 'Event', '/events/', '[]', 1, 1, 'Event', 4),
  ('landing', 'Landing page', NULL, '[]', 0, 0, 'WebPage', 5);

-- Every page, post, portfolio piece, event... One row per site, locale and item. Live columns are what the site
-- renders; a published item's pending edits wait in draft_json until Publish (never-published items are edited in
-- place). path = full site path incl. locale prefix and trailing slash, built by the API from the tree or the kind's
-- path_prefix. Trash = deleted_at_utc. sort_order is REAL so a drag writes one row (midpoint), not the siblings.
CREATE TABLE content_item (
  content_item_key INTEGER PRIMARY KEY,
  content_item_uuid TEXT NOT NULL UNIQUE CHECK (length(content_item_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  locale_code TEXT NOT NULL,
  translation_uuid TEXT NOT NULL CHECK (length(translation_uuid) = 36),
  content_kind_code TEXT NOT NULL REFERENCES content_kind_catalog (content_kind_code),
  parent_content_item_key INTEGER REFERENCES content_item (content_item_key),
  sort_order REAL NOT NULL DEFAULT 0,
  -- lowercase a-z, 0-9 and single inner hyphens; only home has the empty slug
  slug TEXT NOT NULL CHECK (CASE WHEN content_kind_code = 'home' THEN slug = '' ELSE length(slug) BETWEEN 1 AND 100
    AND slug NOT GLOB '*[^a-z0-9-]*' AND slug NOT GLOB '-*' AND slug NOT GLOB '*-' AND slug NOT GLOB '*--*' END),
  path TEXT NOT NULL CHECK (path GLOB '/*' AND path GLOB '*/' AND path NOT GLOB '*//*' AND path NOT GLOB '*[^a-z0-9/-]*'),
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 300),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(fields_json) AND json_type(fields_json) = 'object'),
  blocks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(blocks_json) AND json_type(blocks_json) = 'array'),
  draft_json TEXT CHECK (draft_json IS NULL OR (json_valid(draft_json) AND json_type(draft_json) = 'object')),
  seo_title TEXT NOT NULL DEFAULT '' CHECK (length(seo_title) <= 300),
  seo_description TEXT NOT NULL DEFAULT '' CHECK (length(seo_description) <= 1000),
  canonical_url TEXT CHECK (canonical_url IS NULL OR canonical_url GLOB 'https://*'),
  share_media_uuid TEXT CHECK (share_media_uuid IS NULL OR length(share_media_uuid) = 36),
  is_noindex INTEGER NOT NULL DEFAULT 0 CHECK (is_noindex IN (0, 1)),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  status_code TEXT NOT NULL DEFAULT 'draft' CHECK (status_code IN ('draft', 'published', 'unpublished')),
  published_at_utc TEXT,
  publish_at_utc TEXT,
  unpublish_at_utc TEXT,
  assistant_touched INTEGER NOT NULL DEFAULT 0 CHECK (assistant_touched IN (0, 1)),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  FOREIGN KEY (site_key, locale_code) REFERENCES site_locale (site_key, locale_code),
  CHECK (status_code <> 'published' OR published_at_utc IS NOT NULL),
  CHECK (content_kind_code <> 'home' OR parent_content_item_key IS NULL),
  CHECK (parent_content_item_key IS NOT content_item_key),
  CHECK (publish_at_utc IS NULL OR unpublish_at_utc IS NULL OR unpublish_at_utc > publish_at_utc)
) STRICT;
-- Site Worker: resolve (site, request path) to an item. Also: no two live items share a path.
CREATE UNIQUE INDEX content_item_site_path ON content_item (site_key, path) WHERE deleted_at_utc IS NULL;
-- One home per site and locale.
CREATE UNIQUE INDEX content_item_site_home ON content_item (site_key, locale_code) WHERE content_kind_code = 'home' AND deleted_at_utc IS NULL;
-- hreflang and translation status: members of a group; also one live row per locale per group.
CREATE UNIQUE INDEX content_item_translation ON content_item (translation_uuid, locale_code) WHERE deleted_at_utc IS NULL;
-- Page tree: children of a parent in order; also the "no trash while children live" trigger.
CREATE INDEX content_item_parent ON content_item (parent_content_item_key, sort_order) WHERE parent_content_item_key IS NOT NULL AND deleted_at_utc IS NULL;
-- Archives, feeds, sitemap and "recently published": published items of a kind per site and locale, newest first.
CREATE INDEX content_item_published ON content_item (site_key, locale_code, content_kind_code, published_at_utc DESC) WHERE status_code = 'published' AND deleted_at_utc IS NULL;
-- Cron: items due to publish (publish_at_utc <= now).
CREATE INDEX content_item_publish_due ON content_item (publish_at_utc) WHERE publish_at_utc IS NOT NULL AND deleted_at_utc IS NULL;
-- Cron: items due to unpublish (unpublish_at_utc <= now).
CREATE INDEX content_item_unpublish_due ON content_item (unpublish_at_utc) WHERE unpublish_at_utc IS NOT NULL AND deleted_at_utc IS NULL;

-- Revision history: a full snapshot of the item after every insert and update. Append-only. Revert = a new draft
-- built from an old snapshot. action_code is derived from what changed.
CREATE TABLE content_item_log (
  content_item_log_key INTEGER PRIMARY KEY,
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  action_code TEXT NOT NULL CHECK (action_code IN ('insert', 'update', 'publish', 'unpublish', 'trash', 'restore')),
  status_code TEXT NOT NULL,
  row_version INTEGER NOT NULL,
  modified_by TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- Revisions screen: one item's history, newest first.
CREATE INDEX content_item_log_item ON content_item_log (content_item_key, content_item_log_key DESC);
-- MCP daily edit cap: count today's rows WHERE modified_by LIKE 'assistant:%' AND created_at_utc >= <day> (use this exact LIKE term).
CREATE INDEX content_item_log_assistant ON content_item_log (created_at_utc) WHERE modified_by LIKE 'assistant:%';
CREATE TRIGGER content_item_log_no_update BEFORE UPDATE ON content_item_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER content_item_log_no_delete BEFORE DELETE ON content_item_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;

CREATE TRIGGER content_item_no_delete BEFORE DELETE ON content_item BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Insert: log the first revision.
CREATE TRIGGER content_item_after_insert AFTER INSERT ON content_item BEGIN
  INSERT INTO content_item_log (content_item_key, action_code, status_code, row_version, modified_by, snapshot_json)
  SELECT content_item_key, 'insert', status_code, row_version, modified_by, json_object(
    'uuid', content_item_uuid, 'site_key', site_key, 'locale_code', locale_code, 'translation_uuid', translation_uuid,
    'kind', content_kind_code, 'parent_key', parent_content_item_key, 'sort_order', sort_order, 'slug', slug, 'path', path,
    'title', title, 'summary', summary, 'fields', json(fields_json), 'blocks', json(blocks_json), 'draft', json(draft_json),
    'seo_title', seo_title, 'seo_description', seo_description, 'canonical_url', canonical_url, 'share_media_uuid', share_media_uuid,
    'is_noindex', is_noindex, 'is_featured', is_featured, 'status_code', status_code, 'published_at_utc', published_at_utc,
    'publish_at_utc', publish_at_utc, 'unpublish_at_utc', unpublish_at_utc, 'assistant_touched', assistant_touched,
    'deleted_at_utc', deleted_at_utc)
  FROM content_item WHERE content_item_key = NEW.content_item_key;
END;

-- Update: refuse a stale version, bump row_version + modified_at_utc, log the revision (one trigger; see 0001).
CREATE TRIGGER content_item_row_version AFTER UPDATE ON content_item BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE content_item SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE content_item_key = NEW.content_item_key;
  INSERT INTO content_item_log (content_item_key, action_code, status_code, row_version, modified_by, snapshot_json)
  SELECT content_item_key,
    CASE
      WHEN NEW.deleted_at_utc IS NOT NULL AND OLD.deleted_at_utc IS NULL THEN 'trash'
      WHEN NEW.deleted_at_utc IS NULL AND OLD.deleted_at_utc IS NOT NULL THEN 'restore'
      WHEN NEW.status_code = 'published' AND (OLD.status_code <> 'published' OR NEW.published_at_utc IS NOT OLD.published_at_utc) THEN 'publish'
      WHEN NEW.status_code <> 'published' AND OLD.status_code = 'published' THEN 'unpublish'
      ELSE 'update'
    END,
    status_code, row_version, modified_by, json_object(
    'uuid', content_item_uuid, 'site_key', site_key, 'locale_code', locale_code, 'translation_uuid', translation_uuid,
    'kind', content_kind_code, 'parent_key', parent_content_item_key, 'sort_order', sort_order, 'slug', slug, 'path', path,
    'title', title, 'summary', summary, 'fields', json(fields_json), 'blocks', json(blocks_json), 'draft', json(draft_json),
    'seo_title', seo_title, 'seo_description', seo_description, 'canonical_url', canonical_url, 'share_media_uuid', share_media_uuid,
    'is_noindex', is_noindex, 'is_featured', is_featured, 'status_code', status_code, 'published_at_utc', published_at_utc,
    'publish_at_utc', publish_at_utc, 'unpublish_at_utc', unpublish_at_utc, 'assistant_touched', assistant_touched,
    'deleted_at_utc', deleted_at_utc)
  FROM content_item WHERE content_item_key = NEW.content_item_key;
END;

-- A published item's path changed (slug change or move): 301 from the old path, keep chains one hop.
CREATE TRIGGER content_item_path_redirect AFTER UPDATE OF path ON content_item
WHEN OLD.status_code = 'published' AND OLD.path IS NOT NEW.path BEGIN
  -- the item now lives at NEW.path: retire any live redirect away from it
  UPDATE site_redirect SET deleted_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), modified_by = NEW.modified_by
    WHERE site_key = NEW.site_key AND from_path = NEW.path AND deleted_at_utc IS NULL;
  -- older paths that pointed at OLD.path now point straight at NEW.path
  UPDATE site_redirect SET to_path_or_url = NEW.path, modified_by = NEW.modified_by
    WHERE site_key = OLD.site_key AND to_path_or_url = OLD.path AND deleted_at_utc IS NULL;
  UPDATE site_redirect SET deleted_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), modified_by = NEW.modified_by
    WHERE site_key = OLD.site_key AND from_path = OLD.path AND deleted_at_utc IS NULL;
  INSERT INTO site_redirect (site_redirect_uuid, site_key, from_path, to_path_or_url, http_status, source_code, modified_by)
  SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    OLD.site_key, OLD.path, NEW.path, 301, 'auto', NEW.modified_by
  FROM (SELECT printf('%012x', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)) AS h);
END;

-- Tree: a parent is a live item on the same site and locale, of a kind the child's kind allows.
CREATE TRIGGER content_item_tree_insert BEFORE INSERT ON content_item WHEN NEW.parent_content_item_key IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'parent_other_site_or_locale') WHERE NOT EXISTS (
    SELECT 1 FROM content_item p WHERE p.content_item_key = NEW.parent_content_item_key
      AND p.site_key = NEW.site_key AND p.locale_code = NEW.locale_code AND p.deleted_at_utc IS NULL);
  SELECT RAISE(ABORT, 'parent_kind_not_allowed') WHERE NOT EXISTS (
    SELECT 1 FROM content_item p, content_kind_catalog k, json_each(k.parent_kinds_json) a
    WHERE p.content_item_key = NEW.parent_content_item_key AND k.content_kind_code = NEW.content_kind_code AND a.value = p.content_kind_code);
END;

CREATE TRIGGER content_item_tree_update BEFORE UPDATE OF parent_content_item_key, site_key, locale_code, content_kind_code ON content_item BEGIN
  SELECT RAISE(ABORT, 'parent_other_site_or_locale') WHERE NEW.parent_content_item_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM content_item p WHERE p.content_item_key = NEW.parent_content_item_key
      AND p.site_key = NEW.site_key AND p.locale_code = NEW.locale_code AND p.deleted_at_utc IS NULL);
  SELECT RAISE(ABORT, 'parent_kind_not_allowed') WHERE NEW.parent_content_item_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM content_item p, content_kind_catalog k, json_each(k.parent_kinds_json) a
    WHERE p.content_item_key = NEW.parent_content_item_key AND k.content_kind_code = NEW.content_kind_code AND a.value = p.content_kind_code);
  -- no cycles: the new parent may not be the item itself or one of its descendants
  SELECT RAISE(ABORT, 'parent_cycle') WHERE NEW.parent_content_item_key IS NOT NULL AND EXISTS (
    WITH RECURSIVE up (k) AS (
      SELECT NEW.parent_content_item_key
      UNION SELECT c.parent_content_item_key FROM content_item c JOIN up ON c.content_item_key = up.k WHERE c.parent_content_item_key IS NOT NULL)
    SELECT 1 FROM up WHERE k = NEW.content_item_key);
  -- children follow their parent's site and locale, so an item with live children cannot change either
  SELECT RAISE(ABORT, 'has_children') WHERE (NEW.site_key IS NOT OLD.site_key OR NEW.locale_code IS NOT OLD.locale_code) AND EXISTS (
    SELECT 1 FROM content_item c WHERE c.parent_content_item_key = NEW.content_item_key AND c.deleted_at_utc IS NULL);
END;

-- Trash only leaves; restore only under a live parent.
CREATE TRIGGER content_item_tree_trash BEFORE UPDATE OF deleted_at_utc ON content_item BEGIN
  SELECT RAISE(ABORT, 'has_children') WHERE NEW.deleted_at_utc IS NOT NULL AND OLD.deleted_at_utc IS NULL AND EXISTS (
    SELECT 1 FROM content_item c WHERE c.parent_content_item_key = NEW.content_item_key AND c.deleted_at_utc IS NULL);
  SELECT RAISE(ABORT, 'parent_in_trash') WHERE NEW.deleted_at_utc IS NULL AND OLD.deleted_at_utc IS NOT NULL AND EXISTS (
    SELECT 1 FROM content_item p WHERE p.content_item_key = NEW.parent_content_item_key AND p.deleted_at_utc IS NOT NULL);
END;

-- Translation group: every member is the same kind on the same site (locale uniqueness is the index above).
CREATE TRIGGER content_item_translation_insert BEFORE INSERT ON content_item BEGIN
  SELECT RAISE(ABORT, 'translation_group_mismatch') WHERE EXISTS (
    SELECT 1 FROM content_item t WHERE t.translation_uuid = NEW.translation_uuid AND t.deleted_at_utc IS NULL
      AND (t.site_key IS NOT NEW.site_key OR t.content_kind_code IS NOT NEW.content_kind_code));
END;
CREATE TRIGGER content_item_translation_update BEFORE UPDATE OF translation_uuid, site_key, content_kind_code ON content_item BEGIN
  SELECT RAISE(ABORT, 'translation_group_mismatch') WHERE EXISTS (
    SELECT 1 FROM content_item t WHERE t.translation_uuid = NEW.translation_uuid AND t.content_item_key <> NEW.content_item_key
      AND t.deleted_at_utc IS NULL AND (t.site_key IS NOT NEW.site_key OR t.content_kind_code IS NOT NEW.content_kind_code));
END;

-- Content board (EDITING.md): cards move Idea -> Drafting -> Ready for review -> Scheduled -> Posting -> Posted,
-- or Cancelled. A card may link to its draft. Small table (one team's tracker): no index beyond the keys.
CREATE TABLE board_cards (
  board_card_key INTEGER PRIMARY KEY,
  board_card_uuid TEXT NOT NULL UNIQUE CHECK (length(board_card_uuid) = 36),
  site_key INTEGER REFERENCES site_catalog (site_key),
  stage_code TEXT NOT NULL DEFAULT 'idea' CHECK (stage_code IN ('idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  platform_code TEXT,
  due_at_utc TEXT,
  content_item_key INTEGER REFERENCES content_item (content_item_key),
  sort_order REAL NOT NULL DEFAULT 0,
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
CREATE TRIGGER board_cards_row_version AFTER UPDATE ON board_cards BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE board_cards SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE board_card_key = NEW.board_card_key;
END;
CREATE TRIGGER board_cards_no_delete BEFORE DELETE ON board_cards BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Reusable blocks placed by reference (CTA, bio, announcement bar), per site and locale; editing one purges every
-- page carrying its snippet:<uuid> cache tag.
CREATE TABLE snippet (
  snippet_key INTEGER PRIMARY KEY,
  snippet_uuid TEXT NOT NULL UNIQUE CHECK (length(snippet_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  locale_code TEXT NOT NULL,
  translation_uuid TEXT NOT NULL CHECK (length(translation_uuid) = 36),
  display TEXT NOT NULL CHECK (length(display) BETWEEN 1 AND 200),
  blocks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(blocks_json) AND json_type(blocks_json) = 'array'),
  assistant_touched INTEGER NOT NULL DEFAULT 0 CHECK (assistant_touched IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  FOREIGN KEY (site_key, locale_code) REFERENCES site_locale (site_key, locale_code)
) STRICT;
-- Snippet translations: one live row per locale per group.
CREATE UNIQUE INDEX snippet_translation ON snippet (translation_uuid, locale_code) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER snippet_row_version AFTER UPDATE ON snippet BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE snippet SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE snippet_key = NEW.snippet_key;
END;
CREATE TRIGGER snippet_no_delete BEFORE DELETE ON snippet BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Where-used index for snippets, rebuilt on every save of an item (DELETE + INSERT for that item).
CREATE TABLE snippet_usage (
  snippet_key INTEGER NOT NULL REFERENCES snippet (snippet_key),
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  PRIMARY KEY (snippet_key, content_item_key)
) STRICT, WITHOUT ROWID;
-- Rebuild on save: DELETE FROM snippet_usage WHERE content_item_key = ?.
CREATE INDEX snippet_usage_item ON snippet_usage (content_item_key);

-- Tags per site and locale; tag archive pages live at the tag's slug.
CREATE TABLE tag (
  tag_key INTEGER PRIMARY KEY,
  tag_uuid TEXT NOT NULL UNIQUE CHECK (length(tag_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  locale_code TEXT NOT NULL,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 100 AND slug NOT GLOB '*[^a-z0-9-]*' AND slug NOT GLOB '-*' AND slug NOT GLOB '*-' AND slug NOT GLOB '*--*'),
  display TEXT NOT NULL CHECK (length(display) BETWEEN 1 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  FOREIGN KEY (site_key, locale_code) REFERENCES site_locale (site_key, locale_code)
) STRICT;
-- Tag archive: resolve (site, locale, slug); also one live tag per slug.
CREATE UNIQUE INDEX tag_site_slug ON tag (site_key, locale_code, slug) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER tag_row_version AFTER UPDATE ON tag BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE tag SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tag_key = NEW.tag_key;
END;
CREATE TRIGGER tag_no_delete BEFORE DELETE ON tag BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Item <-> tag links, rebuilt on save (DELETE + INSERT for that item).
CREATE TABLE content_tag (
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  tag_key INTEGER NOT NULL REFERENCES tag (tag_key),
  PRIMARY KEY (content_item_key, tag_key)
) STRICT, WITHOUT ROWID;
-- Tag archive and related posts: items carrying a tag.
CREATE INDEX content_tag_tag ON content_tag (tag_key, content_item_key);

-- People credited on content, per site. bio_json is per locale: {"en": "...", "es": "..."}.
CREATE TABLE author (
  author_key INTEGER PRIMARY KEY,
  author_uuid TEXT NOT NULL UNIQUE CHECK (length(author_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 100 AND slug NOT GLOB '*[^a-z0-9-]*' AND slug NOT GLOB '-*' AND slug NOT GLOB '*-' AND slug NOT GLOB '*--*'),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  bio_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bio_json) AND json_type(bio_json) = 'object'),
  avatar_media_uuid TEXT CHECK (avatar_media_uuid IS NULL OR length(avatar_media_uuid) = 36),
  links_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(links_json) AND json_type(links_json) = 'array'),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- Author archive: resolve (site, slug); also one live author per slug.
CREATE UNIQUE INDEX author_site_slug ON author (site_key, slug) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER author_row_version AFTER UPDATE ON author BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE author SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE author_key = NEW.author_key;
END;
CREATE TRIGGER author_no_delete BEFORE DELETE ON author BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Item <-> author links in byline order, rebuilt on save.
CREATE TABLE content_author (
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  author_key INTEGER NOT NULL REFERENCES author (author_key),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (content_item_key, author_key)
) STRICT, WITHOUT ROWID;
-- Author archive: items by an author.
CREATE INDEX content_author_author ON content_author (author_key, content_item_key);

-- Menus per site and locale: 'header', 'footer', plus extras.
CREATE TABLE menu (
  menu_key INTEGER PRIMARY KEY,
  menu_uuid TEXT NOT NULL UNIQUE CHECK (length(menu_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  locale_code TEXT NOT NULL,
  menu_code TEXT NOT NULL CHECK (menu_code <> '' AND menu_code NOT GLOB '*[^a-z0-9_]*'),
  display TEXT NOT NULL DEFAULT '',
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  FOREIGN KEY (site_key, locale_code) REFERENCES site_locale (site_key, locale_code)
) STRICT;
-- Site Worker: load a menu by (site, locale, code); also one live menu per code.
CREATE UNIQUE INDEX menu_site_locale_code ON menu (site_key, locale_code, menu_code) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER menu_row_version AFTER UPDATE ON menu BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE menu SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE menu_key = NEW.menu_key;
END;
CREATE TRIGGER menu_no_delete BEFORE DELETE ON menu BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Menu entries: point at a content item by uuid (moves never break them) or at an external https URL, never both.
CREATE TABLE menu_item (
  menu_item_key INTEGER PRIMARY KEY,
  menu_item_uuid TEXT NOT NULL UNIQUE CHECK (length(menu_item_uuid) = 36),
  menu_key INTEGER NOT NULL REFERENCES menu (menu_key),
  parent_menu_item_key INTEGER REFERENCES menu_item (menu_item_key),
  sort_order REAL NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 200),
  content_item_uuid TEXT REFERENCES content_item (content_item_uuid),
  external_url TEXT CHECK (external_url IS NULL OR external_url GLOB 'https://*' OR external_url GLOB 'mailto:*'),
  is_new_tab INTEGER NOT NULL DEFAULT 0 CHECK (is_new_tab IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  CHECK ((content_item_uuid IS NULL) <> (external_url IS NULL)),
  CHECK (parent_menu_item_key IS NOT menu_item_key)
) STRICT;
-- Site Worker: a menu's entries in order.
CREATE INDEX menu_item_menu ON menu_item (menu_key, sort_order) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER menu_item_row_version AFTER UPDATE ON menu_item BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE menu_item SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE menu_item_key = NEW.menu_item_key;
END;
CREATE TRIGGER menu_item_no_delete BEFORE DELETE ON menu_item BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Shareable preview links (AUTH.md): only the SHA-256 of the random token is stored; 72 h expiry; revocable.
-- Rows never change except revoked_at_utc going from NULL to a time once.
CREATE TABLE preview_token (
  preview_token_key INTEGER PRIMARY KEY,
  preview_token_uuid TEXT NOT NULL UNIQUE CHECK (length(preview_token_uuid) = 36),
  token_sha256 TEXT NOT NULL UNIQUE CHECK (length(token_sha256) = 64 AND token_sha256 NOT GLOB '*[^0-9a-f]*'),
  content_item_key INTEGER NOT NULL REFERENCES content_item (content_item_key),
  created_by TEXT NOT NULL,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at_utc TEXT NOT NULL,
  revoked_at_utc TEXT,
  CHECK (expires_at_utc > created_at_utc)
) STRICT;
-- Preview links list on the item screen.
CREATE INDEX preview_token_item ON preview_token (content_item_key);
CREATE TRIGGER preview_token_no_delete BEFORE DELETE ON preview_token BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER preview_token_only_revoke BEFORE UPDATE ON preview_token
WHEN OLD.revoked_at_utc IS NOT NULL OR NEW.revoked_at_utc IS NULL
  OR NEW.preview_token_uuid IS NOT OLD.preview_token_uuid OR NEW.token_sha256 IS NOT OLD.token_sha256
  OR NEW.content_item_key IS NOT OLD.content_item_key OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_at_utc IS NOT OLD.created_at_utc OR NEW.expires_at_utc IS NOT OLD.expires_at_utc
BEGIN SELECT RAISE(ABORT, 'preview_token_revoke_only'); END;
