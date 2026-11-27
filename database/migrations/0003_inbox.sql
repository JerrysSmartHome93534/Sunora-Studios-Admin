-- 0003 inbox: form submissions (messages), email signups, and the per-IP form rate-limit counters.
-- Public writes: is_test is set by the Worker from the request host (preview and dev hosts = 1), never by the client.
-- Erasure blanks name, email and body (UPDATE); rows are never deleted.

-- One row per form submission. form_uuid names the form_definition (NULL = the built-in contact form);
-- extra form fields go in fields_json.
CREATE TABLE messages (
  message_key INTEGER PRIMARY KEY,
  message_uuid TEXT NOT NULL UNIQUE CHECK (length(message_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  form_uuid TEXT REFERENCES form_definition (form_definition_uuid),
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 200),
  email TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 320),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(fields_json) AND json_type(fields_json) = 'object'),
  status_code TEXT NOT NULL DEFAULT 'new' CHECK (status_code IN ('new', 'read', 'replied', 'archived', 'spam')),
  country_code TEXT CHECK (country_code IS NULL OR length(country_code) = 2),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  erased_at_utc TEXT,
  modified_by TEXT NOT NULL DEFAULT 'public',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- Inbox list per site and status, newest first; also "new messages, 7 days" on the overview.
CREATE INDEX messages_site_status_created ON messages (site_key, status_code, created_at_utc DESC);
CREATE TRIGGER messages_row_version AFTER UPDATE ON messages BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE messages SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE message_key = NEW.message_key;
END;
CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Email signups per site. Written by the public form; erasure blanks email.
CREATE TABLE signups (
  signup_key INTEGER PRIMARY KEY,
  signup_uuid TEXT NOT NULL UNIQUE CHECK (length(signup_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  email TEXT NOT NULL CHECK (length(email) <= 320),
  utm_source TEXT,
  country_code TEXT CHECK (country_code IS NULL OR length(country_code) = 2),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  erased_at_utc TEXT,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- Signup form: INSERT ... ON CONFLICT DO NOTHING per (site, email); erased rows (email '') stay out of it.
CREATE UNIQUE INDEX signups_site_email ON signups (site_key, email) WHERE email <> '';
CREATE TRIGGER signups_no_delete BEFORE DELETE ON signups BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Fixed-window counters per hashed (form, IP) key. Ephemeral: old windows are deleted by the cron.
CREATE TABLE form_limits (
  key_hash_sha256 TEXT PRIMARY KEY CHECK (length(key_hash_sha256) = 64),
  window_start_epoch_s INTEGER NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count >= 0)
) STRICT, WITHOUT ROWID;
