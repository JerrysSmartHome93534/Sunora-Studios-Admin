-- 0006 forms: forms defined as data. fields_json is the field list the shared zod spec validates
-- ([{name, type, label_json, required, ...}]); submissions land in messages with form_uuid = form_definition_uuid.

-- One form per site and form_code (e.g. 'contact', 'booking'). settings_json: success message, notify address, etc.
CREATE TABLE form_definition (
  form_definition_key INTEGER PRIMARY KEY,
  form_definition_uuid TEXT NOT NULL UNIQUE CHECK (length(form_definition_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  form_code TEXT NOT NULL CHECK (form_code <> '' AND form_code NOT GLOB '*[^a-z0-9_]*'),
  display TEXT NOT NULL CHECK (length(display) BETWEEN 1 AND 200),
  fields_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fields_json) AND json_type(fields_json) = 'array'),
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object'),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- Public form endpoint: load a form by (site, code); also one live form per code.
CREATE UNIQUE INDEX form_definition_site_code ON form_definition (site_key, form_code) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER form_definition_row_version AFTER UPDATE ON form_definition BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE form_definition SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE form_definition_key = NEW.form_definition_key;
END;
CREATE TRIGGER form_definition_no_delete BEFORE DELETE ON form_definition BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
