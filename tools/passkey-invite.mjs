#!/usr/bin/env node
// First-person bootstrap for auth.mode = "passkey": nobody is signed in yet, so the first invite is made here.
// Prints the invite link (shown once) and the SQL that stores only the token's SHA-256. Run the SQL yourself:
//   wrangler d1 execute <db> --remote --command "<the INSERT printed below>"
// Usage: node tools/passkey-invite.mjs --email you@example.com --base https://admin.example.com [--hours 72]
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function makeInvite({ email, base, hours = 72, now = new Date() }) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(e)) throw new Error('--email must be an email address');
  if (!/^https:\/\/[a-z0-9.-]+$/.test(base ?? '') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base ?? '')) throw new Error('--base must be the admin origin, e.g. https://admin.example.com');
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const expires = new Date(now.getTime() + hours * 3_600_000).toISOString();
  const sql =
    'INSERT INTO passkey_invite (passkey_invite_uuid, token_sha256, user_email, created_by, created_at_utc, expires_at_utc) VALUES ' +
    `('${randomUUID()}', '${hash}', '${e.replaceAll("'", "''")}', 'bootstrap', '${now.toISOString()}', '${expires}');`;
  return { link: `${base}/#/enroll/${token}`, sql, expires };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const a = {};
    for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
    const r = makeInvite({ email: a.email, base: a.base, hours: Number(a.hours ?? 72) });
    console.log(`link (shown once, valid until ${r.expires}):\n${r.link}\n\nsql:\n${r.sql}`);
  } catch (e) {
    console.error(`passkey-invite: ${e.message}`);
    process.exit(1);
  }
}
