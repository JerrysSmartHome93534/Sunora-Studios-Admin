-- 0001 core: project settings, system key/values, the audit log, sites and their locales, per-site settings,
-- redirects, the release log, job runs and cache purge jobs.
--
-- Rules every editable table follows (standards/DATA_RULES.md), enforced here, not in app code:
--   * <table>_row_version (AFTER UPDATE): the API writes `row_version = ?` with the version it read. If that is not
--     the stored version the write aborts with 'stale_row_version' (API answers 409). Otherwise the trigger bumps
--     row_version by one and stamps modified_at_utc. This needs recursive_triggers OFF (SQLite and D1 default);
--     a test asserts it. An UPDATE that leaves row_version out of its SET list is NOT checked: the API must always
--     send it (see docs/SCHEMA.md, "Writing an UPDATE").
--   * <table>_no_delete: DELETE aborts with 'no_hard_delete'; remove by setting deleted_at_utc.
--   * Append-only tables abort UPDATE and DELETE with 'append_only'.
-- Only ONE un-qualified AFTER UPDATE trigger may exist per table (the row_version one): its own bump is an UPDATE,
-- and any other plain AFTER UPDATE trigger would fire a second time. Other triggers use UPDATE OF <columns>.

-- Project-wide settings edited in the admin (one row per setting_code, value as JSON).
CREATE TABLE settings (
  setting_code TEXT PRIMARY KEY CHECK (setting_code GLOB '[a-z]*' AND setting_code NOT GLOB '*[^a-z0-9_]*'),
  value_json TEXT NOT NULL DEFAULT 'null' CHECK (json_valid(value_json)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER settings_row_version AFTER UPDATE ON settings BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE settings SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE setting_code = NEW.setting_code;
END;
CREATE TRIGGER settings_no_delete BEFORE DELETE ON settings BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- System key/values the Workers keep for themselves (cron cursors, the erasure gate). Not edited by people.
CREATE TABLE meta (
  meta_code TEXT PRIMARY KEY,
  value_text TEXT,
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Who did what, written by the API in the same batch as the change. Append-only. Listed newest first by
-- audit_log_key (monotonic), so it needs no index.
CREATE TABLE audit_log (
  audit_log_key INTEGER PRIMARY KEY,
  at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor TEXT NOT NULL,
  action_code TEXT NOT NULL CHECK (action_code GLOB '[a-z]*' AND action_code NOT GLOB '*[^a-z0-9_.]*'),
  table_name TEXT,
  row_uuid TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1))
) STRICT;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Public sites this admin manages. Rows come only from site.config.jsonc via tools/config-apply.mjs
-- (database/seed/0000_site_catalog.sql, an upsert on site_code so site_key never changes).
CREATE TABLE site_catalog (
  site_key INTEGER PRIMARY KEY,
  site_code TEXT NOT NULL UNIQUE CHECK (site_code <> '' AND site_code NOT GLOB '*[^a-z0-9_]*'),
  host_primary TEXT NOT NULL,
  hosts_preview TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(hosts_preview) AND json_type(hosts_preview) = 'array'),
  theme TEXT NOT NULL,
  is_launched INTEGER NOT NULL DEFAULT 0 CHECK (is_launched IN (0, 1)),
  rum_site_tag TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER site_catalog_no_delete BEFORE DELETE ON site_catalog BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Locales of each site; the is_default row is unprefixed in URLs. From site.config.jsonc via config-apply.
-- Content, snippets, tags and menus reference (site_key, locale_code), so a locale must exist here first.
CREATE TABLE site_locale (
  site_locale_key INTEGER PRIMARY KEY,
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  locale_code TEXT NOT NULL CHECK (locale_code GLOB '[a-z][a-z]*' AND length(locale_code) <= 35),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (site_key, locale_code)
) STRICT;
CREATE TRIGGER site_locale_no_delete BEFORE DELETE ON site_locale BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Per-site settings: name, default SEO, share image, social links and the code-injection allow-list.
-- Every new site gets the default rows (site_catalog_default_settings). code_injection_script_origins is a JSON
-- array of bare https origins; header_scripts / footer_scripts are JSON arrays of script URLs that must sit on one
-- of those origins (standards/AUTH.md). MCP never writes this table.
CREATE TABLE site_setting (
  site_setting_key INTEGER PRIMARY KEY,
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  setting_code TEXT NOT NULL CHECK (setting_code GLOB '[a-z]*' AND setting_code NOT GLOB '*[^a-z0-9_]*'),
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (site_key, setting_code)
) STRICT;
CREATE TRIGGER site_setting_row_version AFTER UPDATE ON site_setting BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE site_setting SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE site_setting_key = NEW.site_setting_key;
END;
CREATE TRIGGER site_setting_no_delete BEFORE DELETE ON site_setting BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Allow-list entries are bare https origins: no path, no wildcard, no userinfo.
CREATE TRIGGER site_setting_origins_insert BEFORE INSERT ON site_setting WHEN NEW.setting_code = 'code_injection_script_origins' BEGIN
  SELECT RAISE(ABORT, 'bad_script_origin') WHERE json_type(NEW.value_json) IS NOT 'array' OR EXISTS (
    SELECT 1 FROM json_each(NEW.value_json) WHERE type <> 'text' OR value NOT GLOB 'https://[a-z0-9]*' OR substr(value, 9) GLOB '*[^a-z0-9.:-]*');
END;
CREATE TRIGGER site_setting_origins_update BEFORE UPDATE OF value_json ON site_setting WHEN NEW.setting_code = 'code_injection_script_origins' BEGIN
  SELECT RAISE(ABORT, 'bad_script_origin') WHERE json_type(NEW.value_json) IS NOT 'array' OR EXISTS (
    SELECT 1 FROM json_each(NEW.value_json) WHERE type <> 'text' OR value NOT GLOB 'https://[a-z0-9]*' OR substr(value, 9) GLOB '*[^a-z0-9.:-]*');
END;

-- Injected scripts must come from an allowed origin of the same site.
CREATE TRIGGER site_setting_scripts_update BEFORE UPDATE OF value_json ON site_setting WHEN NEW.setting_code IN ('header_scripts', 'footer_scripts') BEGIN
  SELECT RAISE(ABORT, 'script_origin_not_allowed') WHERE json_type(NEW.value_json) IS NOT 'array' OR EXISTS (
    SELECT 1 FROM json_each(NEW.value_json) s
    WHERE s.type <> 'text' OR NOT EXISTS (
      SELECT 1 FROM site_setting o, json_each(o.value_json) a
      WHERE o.site_key = NEW.site_key AND o.setting_code = 'code_injection_script_origins' AND s.value GLOB a.value || '/*'));
END;

CREATE TRIGGER site_catalog_default_settings AFTER INSERT ON site_catalog BEGIN
  INSERT INTO site_setting (site_key, setting_code, value_json) VALUES
    (NEW.site_key, 'site_name', '""'),
    (NEW.site_key, 'seo_title_pattern', '"%s"'),
    (NEW.site_key, 'seo_description', '""'),
    (NEW.site_key, 'share_media_uuid', 'null'),
    (NEW.site_key, 'social_links', '[]'),
    (NEW.site_key, 'code_injection_script_origins', '[]'),
    (NEW.site_key, 'header_scripts', '[]'),
    (NEW.site_key, 'footer_scripts', '[]');
END;

-- Redirects per site: automatic 301s when a published path changes (content_item_path_redirect) plus manual ones.
-- to_path_or_url is a site path or an absolute https URL.
CREATE TABLE site_redirect (
  site_redirect_key INTEGER PRIMARY KEY,
  site_redirect_uuid TEXT NOT NULL UNIQUE CHECK (length(site_redirect_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  from_path TEXT NOT NULL CHECK (from_path GLOB '/*'),
  to_path_or_url TEXT NOT NULL CHECK (to_path_or_url GLOB '/*' OR to_path_or_url GLOB 'https://*'),
  http_status INTEGER NOT NULL DEFAULT 301 CHECK (http_status IN (301, 302, 307, 308)),
  source_code TEXT NOT NULL DEFAULT 'manual' CHECK (source_code IN ('auto', 'manual', 'import')),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  CHECK (from_path IS NOT to_path_or_url)
) STRICT;
-- Site Worker: on a miss, look up the live redirect for (site, request path). Also keeps one live redirect per path.
CREATE UNIQUE INDEX site_redirect_from ON site_redirect (site_key, from_path) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER site_redirect_row_version AFTER UPDATE ON site_redirect BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE site_redirect SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE site_redirect_key = NEW.site_redirect_key;
END;
CREATE TRIGGER site_redirect_no_delete BEFORE DELETE ON site_redirect BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Release log, one row per deploy, written by the deploy script (Neighborhood Blocks v5). Append-only.
CREATE TABLE release (
  release_key INTEGER PRIMARY KEY,
  worker_code TEXT NOT NULL CHECK (worker_code IN ('admin', 'site')),
  version_text TEXT NOT NULL,
  git_sha TEXT NOT NULL CHECK (length(git_sha) BETWEEN 7 AND 40 AND git_sha NOT GLOB '*[^0-9a-f]*'),
  deployed_by TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  deployed_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER release_no_update BEFORE UPDATE ON release BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER release_no_delete BEFORE DELETE ON release BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- One row per cron job run (analytics pull, scheduled publish, nightly snapshot...). Feeds the data-health KPI.
CREATE TABLE job_run (
  job_run_key INTEGER PRIMARY KEY,
  job_code TEXT NOT NULL CHECK (job_code GLOB '[a-z]*' AND job_code NOT GLOB '*[^a-z0-9_]*'),
  status_code TEXT NOT NULL DEFAULT 'running' CHECK (status_code IN ('running', 'ok', 'error', 'skipped')),
  rows_written INTEGER NOT NULL DEFAULT 0 CHECK (rows_written >= 0),
  detail_text TEXT NOT NULL DEFAULT '',
  started_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at_utc TEXT
) STRICT;
-- Data health: last run of each job (and its recent history), newest first.
CREATE INDEX job_run_job_started ON job_run (job_code, started_at_utc DESC);
CREATE TRIGGER job_run_no_delete BEFORE DELETE ON job_run BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Cache purges queued by Publish (CONTENT_MODEL.md section 7). The cron sends cache_tags_json to the zone purge API;
-- a failure stays 'pending' with attempts + 1 and a later next_attempt_at_utc (backoff); 'failed' = gave up.
CREATE TABLE purge_job (
  purge_job_key INTEGER PRIMARY KEY,
  purge_job_uuid TEXT NOT NULL UNIQUE CHECK (length(purge_job_uuid) = 36),
  site_key INTEGER REFERENCES site_catalog (site_key),
  cache_tags_json TEXT NOT NULL CHECK (json_valid(cache_tags_json) AND json_type(cache_tags_json) = 'array' AND json_array_length(cache_tags_json) > 0),
  status_code TEXT NOT NULL DEFAULT 'pending' CHECK (status_code IN ('pending', 'running', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_error TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at_utc TEXT
) STRICT;
-- Cron: due jobs (status pending/running, next_attempt_at_utc <= now); also the "cache clearing" badge.
CREATE INDEX purge_job_due ON purge_job (next_attempt_at_utc) WHERE status_code IN ('pending', 'running');
CREATE TRIGGER purge_job_no_delete BEFORE DELETE ON purge_job BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
