import { expect, it } from 'vitest';
import { freshDb } from '../../packages/admin-core/test/helpers.ts';
import { findLiveInvite } from '../../packages/admin-core/src/auth/invite.ts';
import { makeInvite } from '../passkey-invite.mjs';

it('the bootstrap SQL stores only the hash and the invite is live in the app code', async () => {
  const t = await freshDb();
  const r = makeInvite({ email: 'First@Example.test', base: 'https://admin.example.test' });
  (t.sql as unknown as { exec(q: string): void }).exec(r.sql);
  const token = r.link.split('/#/enroll/')[1]!;
  expect(r.sql).not.toContain(token);
  expect(await findLiveInvite(t.db, token)).toMatchObject({ email: 'first@example.test' });
});

it('refuses bad input', () => {
  expect(() => makeInvite({ email: 'nope', base: 'https://a.example' })).toThrow();
  expect(() => makeInvite({ email: 'a@b.test', base: 'ftp://a.example' })).toThrow();
});
