-- 0010 auth: tables for auth.mode = "passkey" (standards/AUTH.md). Unused in the default "access" mode.
-- Static page loads read none of this; /api requests check the session's credential is not revoked. Secrets are never stored:
-- invites keep only the SHA-256 of their token; credentials keep the public key.

-- One WebAuthn credential (passkey) per device. sign_count and last_used_at_utc change on sign-in; revoked_at_utc
-- ends the credential. Never deleted.
CREATE TABLE passkey_credential (
  passkey_credential_key INTEGER PRIMARY KEY,
  passkey_credential_uuid TEXT NOT NULL UNIQUE CHECK (length(passkey_credential_uuid) = 36),
  user_email TEXT NOT NULL CHECK (user_email = lower(trim(user_email)) AND instr(user_email, '@') > 1),
  credential_id TEXT NOT NULL UNIQUE CHECK (credential_id <> '' AND credential_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  public_key_b64url TEXT NOT NULL CHECK (public_key_b64url <> '' AND public_key_b64url NOT GLOB '*[^A-Za-z0-9_-]*'),
  sign_count INTEGER NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(transports_json) AND json_type(transports_json) = 'array'),
  device_label TEXT NOT NULL DEFAULT '' CHECK (length(device_label) <= 100),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at_utc TEXT,
  revoked_at_utc TEXT
) STRICT;
-- "Your devices" list and sign-in allowCredentials: live credentials of one person.
CREATE INDEX passkey_credential_email ON passkey_credential (user_email) WHERE revoked_at_utc IS NULL;
CREATE TRIGGER passkey_credential_no_delete BEFORE DELETE ON passkey_credential BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER passkey_credential_fixed BEFORE UPDATE ON passkey_credential
WHEN NEW.passkey_credential_uuid IS NOT OLD.passkey_credential_uuid OR NEW.user_email IS NOT OLD.user_email
  OR NEW.credential_id IS NOT OLD.credential_id OR NEW.public_key_b64url IS NOT OLD.public_key_b64url
  OR NEW.created_at_utc IS NOT OLD.created_at_utc OR (OLD.revoked_at_utc IS NOT NULL AND NEW.revoked_at_utc IS NOT OLD.revoked_at_utc)
BEGIN SELECT RAISE(ABORT, 'passkey_credential_fixed'); END;

-- Single-use enrolment invites (72 h). Only the SHA-256 of the token is stored. used_at_utc and revoked_at_utc
-- are set once each; nothing else changes.
CREATE TABLE passkey_invite (
  passkey_invite_key INTEGER PRIMARY KEY,
  passkey_invite_uuid TEXT NOT NULL UNIQUE CHECK (length(passkey_invite_uuid) = 36),
  token_sha256 TEXT NOT NULL UNIQUE CHECK (length(token_sha256) = 64 AND token_sha256 NOT GLOB '*[^0-9a-f]*'),
  user_email TEXT NOT NULL CHECK (user_email = lower(trim(user_email)) AND instr(user_email, '@') > 1),
  created_by TEXT NOT NULL,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at_utc TEXT NOT NULL,
  used_at_utc TEXT,
  revoked_at_utc TEXT,
  CHECK (expires_at_utc > created_at_utc)
) STRICT;
CREATE TRIGGER passkey_invite_no_delete BEFORE DELETE ON passkey_invite BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
CREATE TRIGGER passkey_invite_single_use BEFORE UPDATE ON passkey_invite
WHEN NEW.passkey_invite_uuid IS NOT OLD.passkey_invite_uuid OR NEW.token_sha256 IS NOT OLD.token_sha256
  OR NEW.user_email IS NOT OLD.user_email OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_at_utc IS NOT OLD.created_at_utc OR NEW.expires_at_utc IS NOT OLD.expires_at_utc
  OR (OLD.used_at_utc IS NOT NULL AND NEW.used_at_utc IS NOT OLD.used_at_utc)
  OR (OLD.revoked_at_utc IS NOT NULL AND NEW.revoked_at_utc IS NOT OLD.revoked_at_utc)
BEGIN SELECT RAISE(ABORT, 'invite_already_used'); END;
