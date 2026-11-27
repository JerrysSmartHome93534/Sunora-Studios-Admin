// Preview links (standards/AUTH.md): random token, only its SHA-256 stored, 72 h expiry, revocable.
// Table: preview_token (0005_content.sql). The page served for a valid token carries `noindex` (Phase F/L).

import { uuidv7 } from '@tpl/core/ids';
import type { Db } from './db.ts';

export const PREVIEW_TTL_HOURS = 72;

export const sha256Hex = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const randomToken = (bytes = 32): string => {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let s = '';
  for (const b of raw) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Constant-time comparison of two equal-length strings (hex digests here). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export interface CreatedPreview {
  /** The only time the plain token exists: put it in the link. */
  token: string;
  uuid: string;
  expiresAt: string;
}

/** Create a preview token for a content item. `ttlHours` defaults to 72. */
export async function createPreviewToken(
  db: Db,
  input: { contentItemKey: number; createdBy: string; ttlHours?: number; now?: Date },
): Promise<CreatedPreview> {
  const now = input.now ?? new Date();
  const token = randomToken(32);
  const uuid = uuidv7(now.getTime());
  const expiresAt = new Date(now.getTime() + (input.ttlHours ?? PREVIEW_TTL_HOURS) * 3_600_000).toISOString();
  await db
    .prepare(
      'INSERT INTO preview_token (preview_token_uuid, token_sha256, content_item_key, created_by, created_at_utc, expires_at_utc) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(uuid, await sha256Hex(token), input.contentItemKey, input.createdBy, now.toISOString(), expiresAt)
    .run();
  return { token, uuid, expiresAt };
}

export type PreviewCheck =
  | { ok: true; contentItemKey: number; uuid: string; expiresAt: string }
  | { ok: false; reason: 'unknown' | 'expired' | 'revoked' };

/** Check a presented token: hash it, look the hash up, compare in constant time, then expiry and revocation. */
export async function verifyPreviewToken(db: Db, token: string, now: Date = new Date()): Promise<PreviewCheck> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) return { ok: false, reason: 'unknown' };
  const hash = await sha256Hex(token);
  const row = await db
    .prepare('SELECT preview_token_uuid AS uuid, token_sha256, content_item_key, expires_at_utc, revoked_at_utc FROM preview_token WHERE token_sha256 = ?')
    .bind(hash)
    .first<{ uuid: string; token_sha256: string; content_item_key: number; expires_at_utc: string; revoked_at_utc: string | null }>();
  if (!row || !timingSafeEqualStr(row.token_sha256, hash)) return { ok: false, reason: 'unknown' };
  if (row.revoked_at_utc !== null) return { ok: false, reason: 'revoked' };
  if (!(row.expires_at_utc > now.toISOString())) return { ok: false, reason: 'expired' };
  return { ok: true, contentItemKey: row.content_item_key, uuid: row.uuid, expiresAt: row.expires_at_utc };
}

/** Revoke by uuid. True when a live token was revoked now; false when unknown or already revoked. */
export async function revokePreviewToken(db: Db, uuid: string, now: Date = new Date()): Promise<boolean> {
  const r = await db
    .prepare('UPDATE preview_token SET revoked_at_utc = ? WHERE preview_token_uuid = ? AND revoked_at_utc IS NULL')
    .bind(now.toISOString(), uuid)
    .run();
  return r.meta.changes === 1;
}
