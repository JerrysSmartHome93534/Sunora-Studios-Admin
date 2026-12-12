-- 0017 crm skeleton (extends 0004 contacts; standards/CRM.md): organizations, which people belong to them, and free-text
-- notes on a person. Contacts carry no site_key (they are project-wide), so these tables carry none either.
-- 0004 tables are untouched. No foreign keys to helpdesk or booking tables: the timeline is a read-time view (CRM.md).
--
-- Erasure (standards/DATA_RULES.md "Erasure"): the erasure batch of 0004 also removes the person's organization links
-- (allowed by the same meta gate 'erasure_contact_key') and blanks their notes. Notes are never deleted:
--   DELETE FROM contact_organization WHERE contact_key = ?1;
--   UPDATE contact_note SET body = '', author = '', row_version = <read version> WHERE contact_key = ?1;
-- Organizations are not personal data and are left alone.

-- A company, band, outlet or any other group of people. Soft delete only.
CREATE TABLE organization (
  organization_key INTEGER PRIMARY KEY,
  organization_uuid TEXT NOT NULL UNIQUE CHECK (length(organization_uuid) = 36),
  name TEXT NOT NULL CHECK (trim(name) <> '' AND length(name) <= 200),
  website TEXT NOT NULL DEFAULT '' CHECK (length(website) <= 500 AND website NOT GLOB '* *'),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  status_code TEXT NOT NULL DEFAULT 'prospect' CHECK (status_code IN ('prospect', 'active', 'partner', 'former', 'other')),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- Organizations list: live rows by name, with the uuid as a stable tie-break for paging.
CREATE INDEX organization_name ON organization (name COLLATE NOCASE, organization_uuid) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER organization_row_version AFTER UPDATE ON organization BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE organization SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE organization_key = NEW.organization_key;
END;
CREATE TRIGGER organization_no_delete BEFORE DELETE ON organization BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Which person belongs to which organization, with their role there. Ending a link sets deleted_at_utc; the same pair
-- can be linked again later. At most one live primary organization per person.
CREATE TABLE contact_organization (
  contact_organization_key INTEGER PRIMARY KEY,
  contact_organization_uuid TEXT NOT NULL UNIQUE CHECK (length(contact_organization_uuid) = 36),
  contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  organization_key INTEGER NOT NULL REFERENCES organization (organization_key),
  role_title TEXT NOT NULL DEFAULT '' CHECK (length(role_title) <= 200),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- One live link per person and organization.
CREATE UNIQUE INDEX contact_organization_pair ON contact_organization (contact_key, organization_key) WHERE deleted_at_utc IS NULL;
-- One live primary organization per person.
CREATE UNIQUE INDEX contact_organization_primary ON contact_organization (contact_key) WHERE is_primary = 1 AND deleted_at_utc IS NULL;
-- Organization detail screen: the people of one organization.
CREATE INDEX contact_organization_org ON contact_organization (organization_key) WHERE deleted_at_utc IS NULL;
CREATE TRIGGER contact_organization_row_version AFTER UPDATE ON contact_organization BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE contact_organization SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE contact_organization_key = NEW.contact_organization_key;
END;
-- Deletable only inside the erasure batch of that contact (meta gate, as contact_identity in 0004).
CREATE TRIGGER contact_organization_no_delete BEFORE DELETE ON contact_organization
WHEN OLD.contact_key IS NOT (SELECT CAST(value_text AS INTEGER) FROM meta WHERE meta_code = 'erasure_contact_key')
BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- A free-text note on a person, optionally about one organization. Pinned notes show first. Erasure blanks body and
-- author; the row stays. Removing a note sets deleted_at_utc.
CREATE TABLE contact_note (
  contact_note_key INTEGER PRIMARY KEY,
  contact_note_uuid TEXT NOT NULL UNIQUE CHECK (length(contact_note_uuid) = 36),
  contact_key INTEGER NOT NULL REFERENCES contact (contact_key),
  organization_key INTEGER REFERENCES organization (organization_key),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 10000),
  author TEXT NOT NULL DEFAULT 'system',
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT
) STRICT;
-- Contact detail and timeline: live notes of one person, pinned first, newest first.
CREATE INDEX contact_note_contact ON contact_note (contact_key, is_pinned DESC, created_at_utc DESC) WHERE deleted_at_utc IS NULL;
-- Organization detail screen: notes that mention one organization.
CREATE INDEX contact_note_org ON contact_note (organization_key, created_at_utc DESC) WHERE organization_key IS NOT NULL AND deleted_at_utc IS NULL;
CREATE TRIGGER contact_note_row_version AFTER UPDATE ON contact_note BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE contact_note SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE contact_note_key = NEW.contact_note_key;
END;
CREATE TRIGGER contact_note_no_delete BEFORE DELETE ON contact_note BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
