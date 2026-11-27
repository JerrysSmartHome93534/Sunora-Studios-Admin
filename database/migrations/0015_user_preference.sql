-- 0015 user preferences: each signed-in person's own admin look (View panel: light/dark/schedule, accent palette,
-- background style, high contrast). Text size is per browser and never stored here. Read once per admin load
-- (GET /api/me/preferences); written only on Apply.

-- One row per person (actor = the Access email or service name). prefs_json is validated by the API (zod);
-- the CHECK only guards that it is a JSON object. Never deleted; row_version as everywhere.
CREATE TABLE user_preference (
  user_preference_key INTEGER PRIMARY KEY,
  user_preference_uuid TEXT NOT NULL UNIQUE CHECK (length(user_preference_uuid) = 36),
  actor_text TEXT NOT NULL UNIQUE CHECK (actor_text <> '' AND length(actor_text) <= 320),
  prefs_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(prefs_json) AND json_type(prefs_json) = 'object' AND length(prefs_json) <= 4000),
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_by TEXT
) STRICT;
CREATE TRIGGER user_preference_row_version AFTER UPDATE ON user_preference BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE user_preference SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_preference_key = NEW.user_preference_key;
END;
CREATE TRIGGER user_preference_no_delete BEFORE DELETE ON user_preference BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER user_preference_fixed BEFORE UPDATE ON user_preference
WHEN NEW.user_preference_uuid IS NOT OLD.user_preference_uuid OR NEW.actor_text IS NOT OLD.actor_text OR NEW.created_at_utc IS NOT OLD.created_at_utc
BEGIN SELECT RAISE(ABORT, 'user_preference_fixed'); END;
