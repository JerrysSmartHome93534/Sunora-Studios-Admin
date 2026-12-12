-- 0018 booking: skeleton for visitors booking appointments or meetings (booking types, weekly availability rules,
-- the bookings themselves). Schema only; the screens, slot list and emails come later (standards/BOOKING.md).
-- Conventions as 0001 and 0003: row_version + no hard deletes (cancel by status_code, retire a type by is_active),
-- is_test set by the Worker from the request host, erasure blanks name, email, notes and the cancel token (UPDATE).
-- Times: booking instants are UTC (*_at_utc); availability rules are local wall-clock time plus an IANA zone.
-- Double booking: the partial unique index on booking stops two live bookings starting at the same instant for one
-- type. Partial OVERLAPS (different start, overlapping span, buffers, max_per_day) are checked by the API in the
-- same D1 batch as the insert; SQL cannot express a range-overlap rule in SQLite.
-- Depends on 0001 (site_catalog) and 0004 (contact) only.

-- What can be booked on a site (for example "30 minute intro call"). One row per type; retire with is_active = 0.
CREATE TABLE booking_type (
  booking_type_key INTEGER PRIMARY KEY,
  booking_type_uuid TEXT NOT NULL UNIQUE CHECK (length(booking_type_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  name TEXT NOT NULL CHECK (name <> '' AND length(name) <= 200),
  slug TEXT NOT NULL CHECK (slug <> '' AND slug NOT GLOB '*[^a-z0-9-]*' AND length(slug) <= 100),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 1440),
  buffer_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 720),
  location TEXT NOT NULL DEFAULT '' CHECK (length(location) <= 500),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  max_per_day INTEGER CHECK (max_per_day IS NULL OR max_per_day >= 1),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (site_key, slug)
) STRICT;
CREATE TRIGGER booking_type_row_version AFTER UPDATE ON booking_type BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE booking_type SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE booking_type_key = NEW.booking_type_key;
END;
CREATE TRIGGER booking_type_no_delete BEFORE DELETE ON booking_type BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- Weekly opening hours of a booking type, in local time. weekday 0 = Sunday .. 6 = Saturday. Several rows per
-- weekday give split days. valid_from / valid_to (local dates, inclusive, NULL = open ended) bound a seasonal rule.
CREATE TABLE availability_rule (
  availability_rule_key INTEGER PRIMARY KEY,
  availability_rule_uuid TEXT NOT NULL UNIQUE CHECK (length(availability_rule_uuid) = 36),
  booking_type_key INTEGER NOT NULL REFERENCES booking_type (booking_type_key),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_local_time TEXT NOT NULL CHECK (start_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local_time < '24:00'),
  end_local_time TEXT NOT NULL CHECK (end_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local_time <= '24:00'),
  timezone TEXT NOT NULL CHECK (timezone GLOB '[A-Z]*/*' OR timezone = 'UTC'),
  valid_from TEXT CHECK (valid_from IS NULL OR valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  valid_to TEXT CHECK (valid_to IS NULL OR valid_to GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (start_local_time < end_local_time),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
) STRICT;
-- Slot list: the rules of one booking type for a weekday.
CREATE INDEX availability_rule_type_weekday ON availability_rule (booking_type_key, weekday);
CREATE TRIGGER availability_rule_row_version AFTER UPDATE ON availability_rule BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE availability_rule SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE availability_rule_key = NEW.availability_rule_key;
END;
CREATE TRIGGER availability_rule_no_delete BEFORE DELETE ON availability_rule BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- One row per booking request. Written by the public form (modified_by 'public'); is_test comes from the host.
-- cancel_token_hash_sha256 is the SHA-256 of the token in the visitor's cancel link (the token itself is never
-- stored); it is cleared on use, expiry cleanup or erasure. Erasure blanks name, email, notes and the token.
CREATE TABLE booking (
  booking_key INTEGER PRIMARY KEY,
  booking_uuid TEXT NOT NULL UNIQUE CHECK (length(booking_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  booking_type_key INTEGER NOT NULL REFERENCES booking_type (booking_type_key),
  contact_key INTEGER REFERENCES contact (contact_key),
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 200),
  email TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 320),
  start_at_utc TEXT NOT NULL CHECK (start_at_utc GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z'),
  end_at_utc TEXT NOT NULL CHECK (end_at_utc GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z'),
  status_code TEXT NOT NULL DEFAULT 'requested' CHECK (status_code IN ('requested', 'confirmed', 'cancelled', 'no_show', 'done')),
  cancel_token_hash_sha256 TEXT CHECK (cancel_token_hash_sha256 IS NULL OR (length(cancel_token_hash_sha256) = 64 AND cancel_token_hash_sha256 NOT GLOB '*[^0-9a-f]*')),
  cancel_token_expires_at_utc TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  erased_at_utc TEXT,
  modified_by TEXT NOT NULL DEFAULT 'public',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (start_at_utc < end_at_utc),
  CHECK (cancel_token_hash_sha256 IS NULL OR cancel_token_expires_at_utc IS NOT NULL)
) STRICT;
-- No double booking: one live (requested or confirmed) booking per type and start instant. The API checks overlaps.
CREATE UNIQUE INDEX booking_live_slot ON booking (booking_type_key, start_at_utc) WHERE status_code IN ('requested', 'confirmed');
-- Admin Bookings list per site and status, soonest first; also "upcoming bookings" on the overview.
CREATE INDEX booking_site_status_start ON booking (site_key, status_code, start_at_utc);
-- Cancel link: look the booking up by token hash.
CREATE UNIQUE INDEX booking_cancel_token ON booking (cancel_token_hash_sha256) WHERE cancel_token_hash_sha256 IS NOT NULL;
CREATE TRIGGER booking_row_version AFTER UPDATE ON booking BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE booking SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE booking_key = NEW.booking_key;
END;
CREATE TRIGGER booking_no_delete BEFORE DELETE ON booking BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
-- A booking and its type belong to the same site.
CREATE TRIGGER booking_same_site BEFORE INSERT ON booking
BEGIN
  SELECT RAISE(ABORT, 'booking_type_other_site')
    WHERE NOT EXISTS (SELECT 1 FROM booking_type WHERE booking_type_key = NEW.booking_type_key AND site_key = NEW.site_key);
END;
