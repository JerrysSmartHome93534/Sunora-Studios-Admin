-- 0004 contacts (CRM, from Armando 0013): one contact per person, identities per channel, consent as an append-only
-- ledger, suppression by email hash (outlives erasure), touches, duplicate-match queue, CSV import staging.
--
-- Erasure gate (standards/DATA_RULES.md "Erasure"): identities and touches of one contact may be deleted only inside
-- the erasure batch, which first inserts meta ('erasure_contact_key', <contact_key>) and deletes that meta row last:
--   INSERT INTO meta (meta_code, value_text) VALUES ('erasure_contact_key', ?1);
--   DELETE FROM contact_identity WHERE contact_key = ?1;  DELETE FROM contact_touch_log WHERE contact_key = ?1;
--   UPDATE contact SET display_name = '', notes = '', deleted_at_utc = ..., row_version = ?2 WHERE contact_key = ?1;
--   (blank messages / signups), DELETE FROM meta WHERE meta_code = 'erasure_contact_key';
-- D1 batches are atomic, so the gate is never left open.

-- A person. merged_into_contact_key points at the survivor of a merge (one level deep).
CREATE TABLE contact (
  contact_key INTEGER PRIMARY KEY,
  contact_uuid TEXT NOT NULL UNIQUE CHECK (length(contact_uuid) = 36),
  display_name TEXT NOT NULL DEFAULT '' CHECK (length(display_name) <= 200),
  lifecycle_code TEXT NOT NULL DEFAULT 'subscriber' CHECK (lifecycle_code IN ('subscriber', 'lead', 'client', 'collaborator', 'fan', 'press', 'other')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  merged_into_contact_key INTEGER REFERENCES contact (contact_key),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  CHECK (merged_into_contact_key IS NULL OR merged_into_contact_key <> contact_key)
) STRICT;
-- Contacts list: live, unmerged contacts, most recently changed first.
CREATE INDEX contact_modified ON contact (modified_at_utc DESC, contact_uuid DESC) WHERE deleted_at_utc IS NULL AND merged_into_contact_key IS NULL;
-- Unmerge and the merge guard: contacts merged into a given survivor.
CREATE INDEX contact_merged_into ON contact (merged_into_contact_key) WHERE merged_into_contact_key IS NOT NULL;
CREATE TRIGGER contact_row_version AFTER UPDATE ON contact BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE contact SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE contact_key = NEW.contact_key;
END;
CREATE TRIGGER contact_no_delete BEFORE DELETE ON contact BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
-- A merge is one level deep: the target is not merged, and the merged contact has nothing merged into it.
CREATE TRIGGER contact_merge_guard BEFORE UPDATE OF merged_into_contact_key ON contact WHEN NEW.merged_into_contact_key IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'merge_target_is_merged')
    WHERE EXISTS (SELECT 1 FROM contact WHERE contact_key = NEW.merged_into_contact_key AND merged_into_contact_key IS NOT NULL);
  SELECT RAISE(ABORT, 'merge_source_has_merges')
    WHERE EXISTS (SELECT 1 FROM contact WHERE merged_into_contact_key = NEW.contact_key);
END;

-- How to reach a contact on one channel. original_contact_key never changes: a merge moves contact_key to the
-- survivor, unmerge moves it back.
CREATE TABLE contact_identity (
  contact_identity_key INTEGER PRIMARY KEY,
  contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  original_contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  channel_code TEXT NOT NULL CHECK (channel_code IN ('email', 'instagram', 'linkedin', 'tiktok', 'phone', 'website')),
  value_raw TEXT NOT NULL,
  value_normalized TEXT NOT NULL CHECK (
    value_normalized <> '' AND value_normalized = lower(trim(value_normalized)) AND
    CASE channel_code
      WHEN 'email' THEN instr(value_normalized, '@') > 1 AND value_normalized NOT GLOB '* *'
      WHEN 'phone' THEN value_normalized NOT GLOB '*[^0-9+]*' AND length(value_normalized) >= 7
      WHEN 'website' THEN value_normalized NOT GLOB '* *' AND instr(value_normalized, '.') > 0
      ELSE value_normalized NOT GLOB '*[ /@]*'
    END),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  source_code TEXT NOT NULL CHECK (source_code IN ('signup', 'message', 'import_csv', 'import_linkedin', 'manual')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (channel_code, value_normalized)
) STRICT;
-- Contact detail screen and erasure: identities of one contact.
CREATE INDEX contact_identity_contact ON contact_identity (contact_key);
-- Unmerge: identities that moved away from their original contact.
CREATE INDEX contact_identity_original ON contact_identity (original_contact_key) WHERE original_contact_key <> contact_key;
CREATE TRIGGER contact_identity_no_delete BEFORE DELETE ON contact_identity
WHEN OLD.contact_key IS NOT (SELECT CAST(value_text AS INTEGER) FROM meta WHERE meta_code = 'erasure_contact_key')
BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Consent ledger: every opt-in and withdrawal, append-only (kept through erasure as proof of basis).
CREATE TABLE contact_consent_log (
  contact_consent_log_key INTEGER PRIMARY KEY,
  contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  channel_code TEXT NOT NULL CHECK (channel_code IN ('email', 'instagram', 'linkedin', 'tiktok', 'phone', 'website')),
  basis_code TEXT NOT NULL CHECK (basis_code IN ('form_opt_in', 'imported_connection', 'manual_note', 'withdrawn')),
  source_text TEXT NOT NULL DEFAULT '',
  site_key INTEGER REFERENCES site_catalog (site_key),
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- Current consent of a contact: latest ledger row per channel.
CREATE INDEX contact_consent_log_contact ON contact_consent_log (contact_key, created_at_utc DESC);
CREATE TRIGGER contact_consent_log_no_update BEFORE UPDATE ON contact_consent_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER contact_consent_log_no_delete BEFORE DELETE ON contact_consent_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Never-contact list by SHA-256 of the normalized email. Survives erasure so an erased person is never re-added.
CREATE TABLE contact_suppression (
  email_hash_sha256 TEXT PRIMARY KEY CHECK (length(email_hash_sha256) = 64 AND email_hash_sha256 NOT GLOB '*[^0-9a-f]*'),
  reason_code TEXT NOT NULL CHECK (reason_code IN ('unsubscribe', 'bounce', 'complaint', 'erasure', 'manual')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT, WITHOUT ROWID;
CREATE TRIGGER contact_suppression_no_update BEFORE UPDATE ON contact_suppression BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER contact_suppression_no_delete BEFORE DELETE ON contact_suppression BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Each signup, message or import row linked to a contact (source_table + source_key). Append-only, except deletes
-- inside the erasure gate. A merge re-points rows by inserting nothing: queries resolve merged_into_contact_key.
CREATE TABLE contact_touch_log (
  contact_touch_log_key INTEGER PRIMARY KEY,
  contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  touch_code TEXT NOT NULL CHECK (touch_code IN ('signup', 'message', 'import')),
  source_table TEXT NOT NULL CHECK (source_table IN ('signups', 'messages', 'contact_import_staging')),
  source_key INTEGER NOT NULL,
  site_key INTEGER REFERENCES site_catalog (site_key),
  occurred_at_utc TEXT NOT NULL,
  UNIQUE (source_table, source_key)
) STRICT;
-- Contact timeline: touches of one contact, newest first.
CREATE INDEX contact_touch_log_contact ON contact_touch_log (contact_key, occurred_at_utc DESC);
CREATE TRIGGER contact_touch_log_no_update BEFORE UPDATE ON contact_touch_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER contact_touch_log_no_delete BEFORE DELETE ON contact_touch_log
WHEN OLD.contact_key IS NOT (SELECT CAST(value_text AS INTEGER) FROM meta WHERE meta_code = 'erasure_contact_key')
BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Possible duplicates for a human to decide (merge or keep separate). Pairs are stored low key first.
CREATE TABLE contact_match_queue (
  contact_match_queue_key INTEGER PRIMARY KEY,
  contact_match_queue_uuid TEXT NOT NULL UNIQUE CHECK (length(contact_match_queue_uuid) = 36),
  contact_key_a INTEGER NOT NULL REFERENCES contact (contact_key),
  contact_key_b INTEGER NOT NULL REFERENCES contact (contact_key),
  reason_text TEXT NOT NULL,
  score REAL NOT NULL,
  status_code TEXT NOT NULL DEFAULT 'open' CHECK (status_code IN ('open', 'merged', 'kept_separate')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_at_utc TEXT,
  decided_by TEXT,
  CHECK (contact_key_a < contact_key_b),
  UNIQUE (contact_key_a, contact_key_b)
) STRICT;
-- Duplicates queue screen and the "needs attention" count: open pairs, best score first.
CREATE INDEX contact_match_queue_open ON contact_match_queue (score DESC) WHERE status_code = 'open';
CREATE TRIGGER contact_match_queue_no_delete BEFORE DELETE ON contact_match_queue BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- CSV import rows parked before promotion to contacts. Scratch data: deleted when a batch is finished.
CREATE TABLE contact_import_staging (
  contact_import_staging_key INTEGER PRIMARY KEY,
  batch_uuid TEXT NOT NULL CHECK (length(batch_uuid) = 36),
  row_number INTEGER NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  status_code TEXT NOT NULL DEFAULT 'pending' CHECK (status_code IN ('pending', 'promoted', 'skipped', 'error')),
  message TEXT NOT NULL DEFAULT '',
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (batch_uuid, row_number)
) STRICT;
