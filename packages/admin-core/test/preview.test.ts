import { describe, expect, it } from 'vitest';
import { PREVIEW_TTL_HOURS, createPreviewToken, revokePreviewToken, sha256Hex, timingSafeEqualStr, verifyPreviewToken } from '../src/auth/preview.ts';
import { b64uLen, freshDb } from './helpers.ts';

async function setup() {
  const t = await freshDb();
  return { db: t.db, sql: t.sql, item: t.addItem().key };
}
const T0 = new Date('2026-11-26T12:00:00.000Z');
const hours = (h: number) => new Date(T0.getTime() + h * 3_600_000);

describe('preview tokens', () => {
  it('stores only the SHA-256, 72 h expiry by default, and verifies', async () => {
    const { db, sql, item } = await setup();
    const p = await createPreviewToken(db, { contentItemKey: item, createdBy: 'jerry@example.test', now: T0 });
    expect(b64uLen(p.token)).toBe(32);
    expect(p.expiresAt).toBe(hours(PREVIEW_TTL_HOURS).toISOString());
    const row = sql.prepare('SELECT * FROM preview_token').get() as Record<string, unknown>;
    expect(row.token_sha256).toBe(await sha256Hex(p.token));
    expect(JSON.stringify(row)).not.toContain(p.token);
    expect(await verifyPreviewToken(db, p.token, hours(1))).toMatchObject({ ok: true, contentItemKey: item, uuid: p.uuid });
  });

  it('expires', async () => {
    const { db, item } = await setup();
    const p = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c', now: T0 });
    expect((await verifyPreviewToken(db, p.token, hours(71.9))).ok).toBe(true);
    expect(await verifyPreviewToken(db, p.token, hours(72))).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyPreviewToken(db, p.token, hours(100))).toEqual({ ok: false, reason: 'expired' });
  });

  it('honours a custom ttl', async () => {
    const { db, item } = await setup();
    const p = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c', now: T0, ttlHours: 1 });
    expect(await verifyPreviewToken(db, p.token, hours(2))).toEqual({ ok: false, reason: 'expired' });
  });

  it('is revocable, once', async () => {
    const { db, item } = await setup();
    const p = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c', now: T0 });
    expect(await revokePreviewToken(db, p.uuid, hours(1))).toBe(true);
    expect(await verifyPreviewToken(db, p.token, hours(2))).toEqual({ ok: false, reason: 'revoked' });
    expect(await revokePreviewToken(db, p.uuid, hours(3))).toBe(false);
    expect(await revokePreviewToken(db, 'no-such-uuid', hours(3))).toBe(false);
  });

  it('refuses unknown, malformed and altered tokens', async () => {
    const { db, item } = await setup();
    const p = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c', now: T0 });
    for (const t of ['', 'short', 'x'.repeat(43), `${p.token}x`, p.token.slice(0, -1), "' OR 1=1 --", 'a'.repeat(300)]) {
      expect(await verifyPreviewToken(db, t, hours(1)), t).toEqual({ ok: false, reason: 'unknown' });
    }
  });

  it('two tokens are different, and compare in constant time', async () => {
    const { db, item } = await setup();
    const a = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c' });
    const b = await createPreviewToken(db, { contentItemKey: item, createdBy: 'a@b.c' });
    expect(a.token).not.toBe(b.token);
    expect(timingSafeEqualStr('abc', 'abc')).toBe(true);
    expect(timingSafeEqualStr('abc', 'abd')).toBe(false);
    expect(timingSafeEqualStr('abc', 'abcd')).toBe(false);
  });
});

