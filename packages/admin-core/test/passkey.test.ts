import { beforeEach, describe, expect, it, vi } from 'vitest';
import { claimInvite, createInvite, findLiveInvite, INVITE_TTL_HOURS } from '../src/auth/invite.ts';
import type { Db } from '../src/auth/db.ts';
import { sha256Hex } from '../src/auth/preview.ts';
import { fakeRateLimit } from '../src/auth/ratelimit.ts';
import { handle } from '../src/index.ts';
import type { WebAuthnLib } from '../src/auth/passkey/routes.ts';
import { CHALLENGE_COOKIE, SESSION_COOKIE, SESSION_TTL_S, openValue, sessionOf, signSession, signValue } from '../src/auth/session.ts';
import { accessEnv, ctx, freshDb, jsonB64u } from './helpers.ts';

const SECRET = 'test-secret-test-secret-test-secret-0123';
// One clock: derived from the real time, because session checks in the handler read Date.now().
const T0 = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (ms: number) => new Date(T0.getTime() + ms);
const H = 3_600_000;

describe('invites', () => {
  it('stores only the hash, expires after 72 h, is single use', async () => {
    const t = await freshDb();
    const db = t.db;
    const inv = await createInvite(db, { email: ' Jerry@Example.test ', createdBy: 'admin@example.test', now: T0 });
    expect(inv.email).toBe('jerry@example.test');
    const row = t.sql.prepare('SELECT * FROM passkey_invite').get() as Record<string, string>;
    expect(row.token_sha256).toBe(await sha256Hex(inv.token));
    expect(JSON.stringify(row)).not.toContain(inv.token);
    expect(row.expires_at_utc).toBe(at(INVITE_TTL_HOURS * H).toISOString());

    expect(await findLiveInvite(db, inv.token, at(71 * H))).toMatchObject({ email: 'jerry@example.test' });
    expect(await findLiveInvite(db, inv.token, at(72 * H))).toBeNull(); // expired
    const live = (await findLiveInvite(db, inv.token, at(H)))!;
    expect(await claimInvite(db, live.tokenSha256, at(H))).toBe(true);
    expect(await claimInvite(db, live.tokenSha256, at(H))).toBe(false); // single use
    expect(await findLiveInvite(db, inv.token, at(2 * H))).toBeNull();
  });

  it('cannot be claimed after expiry or revocation, and rejects junk tokens', async () => {
    const t = await freshDb();
    const db = t.db;
    const a = await createInvite(db, { email: 'a@example.test', createdBy: 'x', now: T0 });
    expect(await claimInvite(db, await sha256Hex(a.token), at(73 * H))).toBe(false);
    const b = await createInvite(db, { email: 'b@example.test', createdBy: 'x', now: T0 });
    t.sql.prepare('UPDATE passkey_invite SET revoked_at_utc = ? WHERE user_email = ?').run(T0.toISOString(), 'b@example.test');
    expect(await findLiveInvite(db, b.token, at(H))).toBeNull();
    for (const bad of [undefined, null, 5, '', 'short', "' OR 1=1 --", 'a'.repeat(300)]) expect(await findLiveInvite(db, bad, at(H))).toBeNull();
    await expect(createInvite(db, { email: 'not-an-email', createdBy: 'x' })).rejects.toThrow();
  });

  it('two racing claims: exactly one wins', async () => {
    const t = await freshDb();
    const db = t.db;
    const inv = await createInvite(db, { email: 'a@example.test', createdBy: 'x', now: T0 });
    const hash = await sha256Hex(inv.token);
    const results = await Promise.all([claimInvite(db, hash, at(H)), claimInvite(db, hash, at(H))]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('session cookie', () => {
  const mk = (cookie: string | null, name = SESSION_COOKIE) => new Request('https://admin.example.test/api/x', { headers: cookie ? { cookie: `${name}=${cookie}` } : {} });

  it('round-trips: carries email, credential id and a 7-day expiry', async () => {
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'cred_1' }, T0.getTime()))!;
    const s = await sessionOf(mk(v), SECRET, T0.getTime() + 1000);
    expect(s).toEqual({ v: 1, u: 'a@example.test', c: 'cred_1', exp: T0.getTime() / 1000 + SESSION_TTL_S });
    expect(SESSION_TTL_S).toBe(7 * 86400);
  });

  it('expires', async () => {
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'c' }, T0.getTime()))!;
    expect(await sessionOf(mk(v), SECRET, T0.getTime() + SESSION_TTL_S * 1000 - 1000)).not.toBeNull();
    expect(await sessionOf(mk(v), SECRET, T0.getTime() + SESSION_TTL_S * 1000 + 1000)).toBeNull();
  });

  it('rejects a tampered payload, a tampered signature, another secret, junk, and a challenge cookie replayed as a session', async () => {
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'c' }, T0.getTime()))!;
    const [p, sig] = v.split('.') as [string, string];
    const forged = jsonB64u({ v: 1, u: 'admin@example.test', c: 'c', exp: 9_999_999_999 });
    const flip = sig.slice(0, -2) + (sig.endsWith('AA') ? 'BB' : 'AA');
    for (const bad of [`${forged}.${sig}`, `${p}.${flip}`, `${p}.`, `.${sig}`, p, 'a.b.c', '', '%%%.%%%']) {
      expect(await sessionOf(mk(bad), SECRET, T0.getTime()), bad).toBeNull();
    }
    expect(await sessionOf(mk(v), `${SECRET}x`, T0.getTime())).toBeNull();
    const chal = (await signValue(SECRET, 'challenge', { u: 'a@example.test', c: 'c', v: 1, exp: 9_999_999_999 }))!;
    expect(await sessionOf(mk(chal), SECRET, T0.getTime())).toBeNull();
    expect(await openValue(SECRET, 'session', 'x'.repeat(5000), 0)).toBeNull();
  });

  it('fails closed with a missing, short or placeholder secret', async () => {
    expect(await signSession(undefined, { email: 'a@b.c', credentialId: 'c' })).toBeNull();
    expect(await signSession('short', { email: 'a@b.c', credentialId: 'c' })).toBeNull();
    expect(await signSession(`REPLACE${'x'.repeat(40)}`, { email: 'a@b.c', credentialId: 'c' })).toBeNull();
    const v = (await signSession(SECRET, { email: 'a@b.c', credentialId: 'c' }, T0.getTime()))!;
    expect(await sessionOf(mk(v), undefined, T0.getTime())).toBeNull();
  });
});

/** An AdminEnv whose DB counts every call, in passkey mode. */
async function passkeyEnv(over: Record<string, unknown> = {}) {
  const t = await freshDb();
  let dbCalls = 0;
  const spy = { prepare: (q: string) => { dbCalls++; return t.db.prepare(q); }, batch: async () => { dbCalls++; return []; } };
  const signin = fakeRateLimit(100);
  const env = accessEnv({ AUTH_MODE: 'passkey', SESSION_SECRET: SECRET, DB: spy as never, SIGNIN: signin as never, PROJECT_NAME: 'Demo', ...over } as never);
  /** A live credential row so sessions naming it pass the revocation check. */
  const credential = (email: string, credentialId: string) =>
    t.sql
      .prepare('INSERT INTO passkey_credential (passkey_credential_uuid, user_email, credential_id, public_key_b64url) VALUES (?, ?, ?, ?)')
      .run(crypto.randomUUID(), email, credentialId, 'AQID');
  return { env, t, signin, dbCalls: () => dbCalls, credential };
}

describe('passkey mode: cookie checks and revocation', () => {
  it('a valid cookie opens /api/health with one revocation lookup; no cookie is 401; /mcp is refused without D1; page loads touch no D1', async () => {
    const { env, dbCalls, credential } = await passkeyEnv();
    credential('a@example.test', 'c');
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'c' }, Date.now()))!;
    const get = (path: string, cookie?: string) =>
      handle(new Request(`https://admin.example.test${path}`, { headers: cookie ? { cookie: `${SESSION_COOKIE}=${v}` } : {} }), env, ctx);
    const ok = await get('/api/health', 'yes');
    expect(ok?.status).toBe(200);
    expect(await ok?.json()).toMatchObject({ ok: true, actor: 'a@example.test' });
    expect((await get('/api/health'))?.status).toBe(401);
    expect(dbCalls()).toBe(1);
    expect((await get('/mcp', 'yes'))?.status).toBe(401);
    expect(await get('/pages', 'yes')).toBeNull(); // static app: served from assets, no identity work
    expect(dbCalls()).toBe(1);
  });

  it('revoking the passkey ends its sessions on the next /api request; other credentials keep working', async () => {
    const p = await passkeyEnv();
    p.credential('a@example.test', 'c1');
    p.credential('a@example.test', 'c2');
    const cookieFor = async (c: string) => `${SESSION_COOKIE}=${(await signSession(SECRET, { email: 'a@example.test', credentialId: c }, Date.now()))!}`;
    const get = async (c: string) => (await handle(new Request('https://admin.example.test/api/health', { headers: { cookie: await cookieFor(c) } }), p.env, ctx))?.status;
    expect(await get('c1')).toBe(200);
    p.t.sql.prepare("UPDATE passkey_credential SET revoked_at_utc = '2026-11-26T12:00:00.000Z' WHERE credential_id = 'c1'").run();
    expect(await get('c1')).toBe(401);
    expect(await get('c2')).toBe(200);
    expect(await get('never-enrolled')).toBe(401);
  });

  it('a tampered cookie is rejected without touching the DB', async () => {
    const { env, dbCalls } = await passkeyEnv();
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'c' }, Date.now()))!;
    const res = await handle(new Request('https://admin.example.test/api/health', { headers: { cookie: `${SESSION_COOKIE}=${v.slice(0, -3)}AAA` } }), env, ctx);
    expect(res?.status).toBe(401);
    expect(dbCalls()).toBe(0);
  });

  it('without SESSION_SECRET every request is refused', async () => {
    const { env } = await passkeyEnv({ SESSION_SECRET: undefined });
    const v = (await signSession(SECRET, { email: 'a@example.test', credentialId: 'c' }, Date.now()))!;
    const res = await handle(new Request('https://admin.example.test/api/health', { headers: { cookie: `${SESSION_COOKIE}=${v}` } }), env, ctx);
    expect(res?.status).toBe(401);
  });
});

describe('passkey mode: enrolment and sign-in flow (library stubbed)', () => {
  const CRED = { id: 'AbCd_-123456', publicKey: new Uint8Array([1, 2, 3, 4]), counter: 0, transports: ['internal'] };
  let lib: WebAuthnLib;
  let verified = true;
  beforeEach(() => {
    verified = true;
    lib = {
      generateRegistrationOptions: (async (o: { userName: string }) => ({ challenge: 'chal-reg', user: { name: o.userName } })) as never,
      verifyRegistrationResponse: (async () => (verified ? { verified: true, registrationInfo: { credential: CRED } } : { verified: false })) as never,
      generateAuthenticationOptions: (async () => ({ challenge: 'chal-login' })) as never,
      verifyAuthenticationResponse: (async () => (verified ? { verified: true, authenticationInfo: { newCounter: 7 } } : { verified: false })) as never,
    };
  });

  const post = (env: Awaited<Awaited<ReturnType<typeof passkeyEnv>>>['env'], path: string, body: unknown, cookies: string[] = [], extra: Record<string, string> = {}) =>
    handle(
      new Request(`https://admin.example.test${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie: cookies.join('; '), ...extra } }),
      env, ctx, undefined, { passkey: { webauthn: lib, now: () => T0 } },
    );
  const cookieOf = (res: Response | null, name: string) => {
    const line = res!.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))!;
    return { pair: line.split(';')[0]!, line };
  };

  async function enrol(p: Awaited<ReturnType<typeof passkeyEnv>>, token: string) {
    const o = await post(p.env, '/public/auth/register/options', { token });
    if (o?.status !== 200) return { options: o, verify: null as Response | null };
    const chal = cookieOf(o, CHALLENGE_COOKIE).pair;
    return { options: o, verify: await post(p.env, '/public/auth/register/verify', { token, response: { id: CRED.id }, deviceLabel: 'Laptop' }, [chal]) };
  }

  it('invite -> register -> session cookie; the invite is then dead; the credential is stored', async () => {
    const p = await passkeyEnv();
    const inv = await createInvite(p.env.DB as unknown as Db, { email: 'new@example.test', createdBy: 'admin', now: T0 });
    const { options, verify } = await enrol(p, inv.token);
    expect(options?.status).toBe(200);
    expect(verify?.status).toBe(200);
    const sess = cookieOf(verify, SESSION_COOKIE);
    expect(sess.line).toMatch(/HttpOnly/);
    expect(sess.line).toMatch(/Secure/);
    expect(sess.line).toMatch(/SameSite=Lax/);
    expect(sess.line).toContain(`Max-Age=${SESSION_TTL_S}`);
    expect(sess.line.startsWith('__Secure-')).toBe(true);
    const cred = p.t.sql.prepare('SELECT user_email, credential_id, device_label, public_key_b64url FROM passkey_credential').get() as Record<string, string>;
    expect(cred).toMatchObject({ user_email: 'new@example.test', credential_id: CRED.id, device_label: 'Laptop', public_key_b64url: 'AQIDBA' });
    // the session works
    const me = await handle(new Request('https://admin.example.test/api/health', { headers: { cookie: sess.pair } }), p.env, ctx);
    expect(await me?.json()).toMatchObject({ actor: 'new@example.test' });
    // single use: a second enrolment with the same token is refused at the first step
    const again = await enrol(p, inv.token);
    expect(again.options?.status).toBe(401);
  });

  it('a failed verification does not burn the invite; a bad one is refused; unknown and expired tokens are 401', async () => {
    const p = await passkeyEnv();
    const inv = await createInvite(p.env.DB as unknown as Db, { email: 'new@example.test', createdBy: 'admin', now: T0 });
    verified = false;
    expect((await enrol(p, inv.token)).verify?.status).toBe(401);
    verified = true;
    expect((await enrol(p, inv.token)).verify?.status).toBe(200);
    expect((await post(p.env, '/public/auth/register/options', { token: 'nope'.repeat(8) }))?.status).toBe(401);
    const old = await createInvite(p.env.DB as unknown as Db, { email: 'old@example.test', createdBy: 'admin', now: new Date(T0.getTime() - 73 * H) });
    expect((await post(p.env, '/public/auth/register/options', { token: old.token }))?.status).toBe(401);
  });

  it('register/verify needs the challenge cookie it was issued with', async () => {
    const p = await passkeyEnv();
    const inv = await createInvite(p.env.DB as unknown as Db, { email: 'new@example.test', createdBy: 'admin', now: T0 });
    expect((await post(p.env, '/public/auth/register/verify', { token: inv.token, response: { id: CRED.id } }))?.status).toBe(401);
    const other = await createInvite(p.env.DB as unknown as Db, { email: 'other@example.test', createdBy: 'admin', now: T0 });
    const o = await post(p.env, '/public/auth/register/options', { token: other.token });
    const chal = cookieOf(o, CHALLENGE_COOKIE).pair; // bound to the other invite
    expect((await post(p.env, '/public/auth/register/verify', { token: inv.token, response: { id: CRED.id } }, [chal]))?.status).toBe(401);
  });

  it('sign in with a registered passkey sets a session, updates the counter; revoked or unknown credentials are refused', async () => {
    const p = await passkeyEnv();
    const inv = await createInvite(p.env.DB as unknown as Db, { email: 'new@example.test', createdBy: 'admin', now: T0 });
    await enrol(p, inv.token);
    const o = await post(p.env, '/public/auth/login/options', {});
    const chal = cookieOf(o, CHALLENGE_COOKIE).pair;
    const ok = await post(p.env, '/public/auth/login/verify', { response: { id: CRED.id } }, [chal]);
    expect(ok?.status).toBe(200);
    expect(cookieOf(ok, SESSION_COOKIE).pair).toContain(`${SESSION_COOKIE}=`);
    expect(p.t.sql.prepare('SELECT sign_count FROM passkey_credential').get()).toEqual({ sign_count: 7 });
    expect((await post(p.env, '/public/auth/login/verify', { response: { id: 'unknown' } }, [chal]))?.status).toBe(401);
    expect((await post(p.env, '/public/auth/login/verify', { response: { id: CRED.id } }))?.status).toBe(401); // no challenge
    p.t.sql.prepare("UPDATE passkey_credential SET revoked_at_utc = '2026-11-26T12:00:00.000Z'").run();
    expect((await post(p.env, '/public/auth/login/verify', { response: { id: CRED.id } }, [chal]))?.status).toBe(401);
  });

  it('sign-in is rate limited per IP (SIGNIN binding) and 429s past the limit', async () => {
    const p = await passkeyEnv({ SIGNIN: fakeRateLimit(2) });
    const hit = () => post(p.env, '/public/auth/login/options', {}, [], { 'cf-connecting-ip': '203.0.113.5' });
    expect((await hit())?.status).toBe(200);
    expect((await hit())?.status).toBe(200);
    expect((await hit())?.status).toBe(429);
    expect((await post(p.env, '/public/auth/login/options', {}, [], { 'cf-connecting-ip': '203.0.113.6' }))?.status).toBe(200);
  });

  it('library errors never reach the response body', async () => {
    const p = await passkeyEnv();
    lib.generateAuthenticationOptions = (async () => { throw new Error('webauthn-library-internal-wording'); }) as never;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(p.env, '/public/auth/login/options', {});
    expect(res?.status).toBe(400);
    expect(await res!.text()).not.toContain('webauthn-library');
    spy.mockRestore();
  });

  it('signed-in people create invites, add and revoke their own devices; others cannot', async () => {
    const p = await passkeyEnv();
    p.credential('me@example.test', 'c0');
    p.credential('else@example.test', 'c9');
    const sess = `${SESSION_COOKIE}=${(await signSession(SECRET, { email: 'me@example.test', credentialId: 'c0' }, Date.now()))!}`;
    const origin = { origin: 'https://admin.example.test' };
    const inv = await post(p.env, '/api/auth/invites', { email: 'Friend@Example.test' }, [sess], origin);
    expect(inv?.status).toBe(201);
    const body = (await inv!.json()) as { link: string; email: string };
    expect(body.email).toBe('friend@example.test');
    expect(body.link).toMatch(/^https:\/\/admin\.example\.test\/#\/enroll\/[A-Za-z0-9_-]{43}$/);
    expect((await post(p.env, '/api/auth/invites', { email: 'x' }, [sess], origin))?.status).toBe(400);
    expect((await post(p.env, '/api/auth/invites', { email: 'a@b.test' }, [], origin))?.status).toBe(401);

    const o = await post(p.env, '/api/auth/devices/options', {}, [sess], origin);
    expect(o?.status).toBe(200);
    const v = await post(p.env, '/api/auth/devices/verify', { response: { id: CRED.id }, deviceLabel: 'Phone' }, [sess, cookieOf(o, CHALLENGE_COOKIE).pair], origin);
    expect(v?.status).toBe(201);
    const list = await handle(new Request('https://admin.example.test/api/auth/devices', { headers: { cookie: sess } }), p.env, ctx, undefined, { passkey: { webauthn: lib } });
    const devices = ((await list!.json()) as { devices: { uuid: string; label: string }[] }).devices;
    expect(devices).toHaveLength(2);
    const phone = devices.find((d) => d.label === 'Phone')!;
    expect(phone).toBeTruthy();
    const other = `${SESSION_COOKIE}=${(await signSession(SECRET, { email: 'else@example.test', credentialId: 'c9' }, Date.now()))!}`;
    expect((await post(p.env, '/api/auth/devices/revoke', { uuid: phone.uuid }, [other], origin))?.status).toBe(404);
    expect((await post(p.env, '/api/auth/devices/revoke', { uuid: phone.uuid }, [sess], origin))?.status).toBe(200);
    expect(p.t.sql.prepare('SELECT count(*) AS n FROM passkey_credential WHERE revoked_at_utc IS NOT NULL').get()).toEqual({ n: 1 });
    expect(p.t.sql.prepare("SELECT revoked_at_utc FROM passkey_credential WHERE credential_id = 'c0'").get()).toEqual({ revoked_at_utc: null });
  });

  it('a cross-site POST to /api/auth is 403 even with a valid session', async () => {
    const p = await passkeyEnv();
    const sess = `${SESSION_COOKIE}=${(await signSession(SECRET, { email: 'me@example.test', credentialId: 'c0' }, Date.now()))!}`;
    expect((await post(p.env, '/api/auth/invites', { email: 'a@b.test' }, [sess], { origin: 'https://evil.example' }))?.status).toBe(403);
  });

  it('logout clears the cookie', async () => {
    const p = await passkeyEnv();
    const res = await post(p.env, '/public/auth/logout', {});
    expect(cookieOf(res, SESSION_COOKIE).line).toContain('Max-Age=0');
  });

  it('passkey routes do not exist in access mode', async () => {
    const env = accessEnv();
    expect((await post(env, '/public/auth/login/options', {}))?.status).toBe(404);
  });
});
