// Single-use enrolment invites for passkey mode (table passkey_invite, 0010_auth.sql).
// Only the SHA-256 of the token is stored. 72 h expiry. One atomic UPDATE claims an invite, so two racing
// registrations cannot both win.

import { uuidv7 } from '@tpl/core/ids';
import type { Db } from './db.ts';
import { randomToken, sha256Hex } from './preview.ts';

export const INVITE_TTL_HOURS = 72;
const EMAIL = /^[^@\s]+@[^@\s]+$/;

export const normalizeEmail = (e: string): string | null => {
  const v = e.trim().toLowerCase();
  return v.length <= 254 && EMAIL.test(v) ? v : null;
};

export interface CreatedInvite {
  /** Shown once, in the invite link. */
  token: string;
  uuid: string;
  email: string;
  expiresAt: string;
}

export async function createInvite(db: Db, input: { email: string; createdBy: string; now?: Date }): Promise<CreatedInvite> {
  const email = normalizeEmail(input.email);
  if (!email) throw new Error('invite: bad email');
  const now = input.now ?? new Date();
  const token = randomToken(32);
  const uuid = uuidv7(now.getTime());
  const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000).toISOString();
  await db
    .prepare('INSERT INTO passkey_invite (passkey_invite_uuid, token_sha256, user_email, created_by, created_at_utc, expires_at_utc) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(uuid, await sha256Hex(token), email, input.createdBy, now.toISOString(), expiresAt)
    .run();
  return { token, uuid, email, expiresAt };
}

export interface LiveInvite {
  email: string;
  tokenSha256: string;
}

/** The invite for a presented token when it is unused, unrevoked and unexpired; otherwise null. Does not consume it. */
export async function findLiveInvite(db: Db, token: unknown, now: Date = new Date()): Promise<LiveInvite | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await db
    .prepare('SELECT user_email FROM passkey_invite WHERE token_sha256 = ? AND used_at_utc IS NULL AND revoked_at_utc IS NULL AND expires_at_utc > ?')
    .bind(hash, now.toISOString())
    .first<{ user_email: string }>();
  return row ? { email: row.user_email, tokenSha256: hash } : null;
}

/** Consume an invite. True only for the one caller whose UPDATE changed the row. */
export async function claimInvite(db: Db, tokenSha256: string, now: Date = new Date()): Promise<boolean> {
  const iso = now.toISOString();
  const r = await db
    .prepare('UPDATE passkey_invite SET used_at_utc = ? WHERE token_sha256 = ? AND used_at_utc IS NULL AND revoked_at_utc IS NULL AND expires_at_utc > ?')
    .bind(iso, tokenSha256, iso)
    .run();
  return r.meta.changes === 1;
}
