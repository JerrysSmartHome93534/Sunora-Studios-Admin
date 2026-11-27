// Passkey mode routes (auth.mode = "passkey", standards/AUTH.md). Only mounted by handle() in that mode.
//   POST /public/auth/register/options  {token}            invite -> WebAuthn creation options
//   POST /public/auth/register/verify   {token, response}   invite + attestation -> credential + session cookie
//   POST /public/auth/login/options     {}                  usernameless sign-in options
//   POST /public/auth/login/verify      {response}          assertion -> session cookie
//   POST /public/auth/logout                                clears the cookie
//   POST /api/auth/invites              {email}             signed in: create an invite (token shown once)
//   GET  /api/auth/devices                                  signed in: your passkeys
//   POST /api/auth/devices/options|verify                   signed in: add another device
//   POST /api/auth/devices/revoke       {uuid}              signed in: revoke one of your passkeys
// Challenges are stateless: signed into a short-lived HttpOnly cookie (no table needed). Errors never carry library text.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { json, jsonError } from '@tpl/core/http';
import { uuidv7 } from '@tpl/core/ids';
import type { AdminEnv } from '../../env.ts';
import type { AdminModule } from '../../modules.ts';
import type { Db } from '../db.ts';
import { claimInvite, createInvite, findLiveInvite, normalizeEmail } from '../invite.ts';
import { isAdminOrigin } from '../origin.ts';
import { ipKey, rateLimiter, rateLimitedResponse } from '../ratelimit.ts';
import {
  CHALLENGE_TTL_S,
  CHALLENGE_COOKIE,
  challengeCookie,
  clearChallengeCookie,
  clearSessionCookie,
  openValue,
  readCookie,
  sessionCookie,
  signSession,
  signValue,
} from '../session.ts';

/** The four library calls, injectable so tests need no authenticator. */
export interface WebAuthnLib {
  generateRegistrationOptions: typeof generateRegistrationOptions;
  verifyRegistrationResponse: typeof verifyRegistrationResponse;
  generateAuthenticationOptions: typeof generateAuthenticationOptions;
  verifyAuthenticationResponse: typeof verifyAuthenticationResponse;
}
const realLib: WebAuthnLib = { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse };

export interface PasskeyDeps {
  webauthn?: WebAuthnLib;
  now?: () => Date;
}

interface ChallengeState {
  /** reg: invite registration, dev: add device, login */
  p: 'reg' | 'dev' | 'login';
  ch: string;
  /** invite token hash (reg) or email (dev) */
  s?: string;
  exp: number;
}

const MAX_BODY = 16 * 1024;
const PUBLIC = '/public/auth/';
const API = '/api/auth/';

const b64u = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (t: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

async function body(req: Request): Promise<Record<string, unknown> | null> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > MAX_BODY) return null;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return null;
    const v: unknown = text ? JSON.parse(text) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const bad = () => jsonError(400, 'invalid request');
const denied = () => jsonError(401, 'sign-in failed');

function withCookies(res: Response, ...cookies: string[]): Response {
  for (const c of cookies) res.headers.append('set-cookie', c);
  return res;
}

/** RP id and expected origin from the request, only when the request came in on one of the admin hosts. */
function relyingParty(req: Request, env: AdminEnv): { rpID: string; origin: string } | null {
  const u = new URL(req.url);
  return isAdminOrigin(u.origin, env) ? { rpID: u.hostname, origin: u.origin } : null;
}

export function passkeyModule(deps: PasskeyDeps = {}): AdminModule {
  const lib = deps.webauthn ?? realLib;
  const clock = deps.now ?? (() => new Date());

  return async (req, env, _ctx, actor) => {
    const { pathname } = new URL(req.url);
    const isPublic = pathname.startsWith(PUBLIC);
    const isApi = pathname.startsWith(API);
    if (!isPublic && !isApi) return null;
    const route = pathname.slice(isPublic ? PUBLIC.length : API.length);
    const method = req.method;
    const now = clock();
    const db = env.DB as unknown as Db;

    try {
      if (isPublic) {
        if (method !== 'POST') return jsonError(405, 'method not allowed');
        if (route === 'logout') return withCookies(json({ ok: true }), clearSessionCookie());
        if (!['register/options', 'register/verify', 'login/options', 'login/verify'].includes(route)) return jsonError(404, 'not found');
        const limited = await rateLimiter(env.SIGNIN, ipKey)(req);
        if (!limited.allowed) return rateLimitedResponse(limited);
        const rp = relyingParty(req, env);
        if (!rp) return denied();
        const b = await body(req);
        if (!b) return bad();
        return await publicRoute(route, b, req, env, db, rp, now);
      }

      // /api/auth/*: handle() guarantees an identity before the chain runs.
      if (!actor) return jsonError(401, 'unauthorized');
      const rp = relyingParty(req, env);
      if (route === 'devices' && method === 'GET') {
        const rows = await db
          .prepare(
            'SELECT passkey_credential_uuid AS uuid, device_label AS label, created_at_utc AS created_at, last_used_at_utc AS last_used_at FROM passkey_credential WHERE user_email = ? AND revoked_at_utc IS NULL ORDER BY passkey_credential_key',
          )
          .bind(actor)
          .all();
        return json({ ok: true, devices: rows.results });
      }
      if (method !== 'POST') return jsonError(405, 'method not allowed');
      const b = await body(req);
      if (!b) return bad();
      if (route === 'invites') {
        const email = typeof b.email === 'string' ? normalizeEmail(b.email) : null;
        if (!email) return bad();
        const inv = await createInvite(db, { email, createdBy: actor, now });
        // The link is built from the request's own admin host, so it works in every environment.
        const link = `${new URL(req.url).origin}/#/enroll/${inv.token}`;
        return json({ ok: true, link, email, expires_at: inv.expiresAt }, { status: 201 });
      }
      if (route === 'devices/options' || route === 'devices/verify' || route === 'devices/revoke') {
        if (route === 'devices/revoke') {
          const uuid = typeof b.uuid === 'string' ? b.uuid : '';
          const r = await db
            .prepare('UPDATE passkey_credential SET revoked_at_utc = ? WHERE passkey_credential_uuid = ? AND user_email = ? AND revoked_at_utc IS NULL')
            .bind(now.toISOString(), uuid, actor)
            .run();
          return r.meta.changes === 1 ? json({ ok: true }) : jsonError(404, 'not found');
        }
        if (!rp) return denied();
        return await deviceRoute(route, b, req, env, db, rp, actor, now);
      }
      return jsonError(404, 'not found');
    } catch (e) {
      console.error('passkey: request failed', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown');
      return jsonError(400, 'invalid request');
    }
  };

  async function liveCredentials(db: Db, email: string) {
    return (await db.prepare('SELECT credential_id, transports_json FROM passkey_credential WHERE user_email = ? AND revoked_at_utc IS NULL').bind(email).all<{
      credential_id: string;
      transports_json: string;
    }>()).results;
  }

  async function challengeOf(req: Request, env: AdminEnv, purpose: ChallengeState['p'], now: Date): Promise<ChallengeState | null> {
    const st = await openValue<ChallengeState>(env.SESSION_SECRET, 'challenge', readCookie(req, CHALLENGE_COOKIE), now.getTime());
    return st && st.p === purpose && typeof st.ch === 'string' ? st : null;
  }

  async function newChallenge(env: AdminEnv, p: ChallengeState['p'], ch: string, s: string | undefined, now: Date, path: string): Promise<string | null> {
    const exp = Math.floor(now.getTime() / 1000) + CHALLENGE_TTL_S;
    const v = await signValue(env.SESSION_SECRET, 'challenge', { p, ch, ...(s ? { s } : {}), exp } satisfies ChallengeState);
    return v ? challengeCookie(v, path) : null;
  }

  async function saveCredential(
    db: Db,
    email: string,
    info: { credential: { id: string; publicKey: Uint8Array; counter: number; transports?: string[] } },
    label: unknown,
    now: Date,
  ): Promise<void> {
    const c = info.credential;
    await db
      .prepare(
        'INSERT INTO passkey_credential (passkey_credential_uuid, user_email, credential_id, public_key_b64url, sign_count, transports_json, device_label, created_at_utc) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(uuidv7(now.getTime()), email, c.id, b64u(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), typeof label === 'string' ? label.trim().slice(0, 100) : '', now.toISOString())
      .run();
  }

  async function registrationOptions(env: AdminEnv, db: Db, rp: { rpID: string }, email: string) {
    const existing = await liveCredentials(db, email);
    return lib.generateRegistrationOptions({
      rpName: env.PROJECT_NAME || rp.rpID,
      rpID: rp.rpID,
      userName: email,
      userID: new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email))),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: JSON.parse(c.transports_json) as string[] })) as never,
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
  }

  async function publicRoute(route: string, b: Record<string, unknown>, req: Request, env: AdminEnv, db: Db, rp: { rpID: string; origin: string }, now: Date) {
    if (route === 'register/options' || route === 'register/verify') {
      const invite = await findLiveInvite(db, b.token, now);
      if (!invite) return denied();
      if (route === 'register/options') {
        const options = await registrationOptions(env, db, rp, invite.email);
        const cookie = await newChallenge(env, 'reg', options.challenge, invite.tokenSha256, now, PUBLIC);
        if (!cookie) return jsonError(503, 'temporarily unavailable');
        return withCookies(json({ ok: true, email: invite.email, options }), cookie);
      }
      const st = await challengeOf(req, env, 'reg', now);
      if (!st || st.s !== invite.tokenSha256 || !b.response) return denied();
      const v = await lib.verifyRegistrationResponse({ response: b.response as never, expectedChallenge: st.ch, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: false });
      if (!v.verified || !v.registrationInfo) return denied();
      // Atomic single use: only the request whose UPDATE changes the row proceeds.
      if (!(await claimInvite(db, invite.tokenSha256, now))) return denied();
      await saveCredential(db, invite.email, v.registrationInfo, b.deviceLabel, now);
      const session = await signSession(env.SESSION_SECRET, { email: invite.email, credentialId: v.registrationInfo.credential.id }, now.getTime());
      if (!session) return jsonError(503, 'temporarily unavailable');
      return withCookies(json({ ok: true, email: invite.email }), sessionCookie(session), clearChallengeCookie(PUBLIC));
    }
    if (route === 'login/options') {
      const options = await lib.generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'preferred' });
      const cookie = await newChallenge(env, 'login', options.challenge, undefined, now, PUBLIC);
      if (!cookie) return jsonError(503, 'temporarily unavailable');
      return withCookies(json({ ok: true, options }), cookie);
    }
    // login/verify
    const st = await challengeOf(req, env, 'login', now);
    const response = b.response as { id?: unknown } | undefined;
    if (!st || !response || typeof response.id !== 'string') return denied();
    const row = await db
      .prepare('SELECT user_email, credential_id, public_key_b64url, sign_count, transports_json FROM passkey_credential WHERE credential_id = ? AND revoked_at_utc IS NULL')
      .bind(response.id)
      .first<{ user_email: string; credential_id: string; public_key_b64url: string; sign_count: number; transports_json: string }>();
    if (!row) return denied();
    const v = await lib.verifyAuthenticationResponse({
      response: b.response as never,
      expectedChallenge: st.ch,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: false,
      credential: { id: row.credential_id, publicKey: unb64u(row.public_key_b64url), counter: row.sign_count, transports: JSON.parse(row.transports_json) as never },
    });
    if (!v.verified) return denied();
    await db
      .prepare('UPDATE passkey_credential SET sign_count = ?, last_used_at_utc = ? WHERE credential_id = ?')
      .bind(v.authenticationInfo.newCounter, now.toISOString(), row.credential_id)
      .run();
    const session = await signSession(env.SESSION_SECRET, { email: row.user_email, credentialId: row.credential_id }, now.getTime());
    if (!session) return jsonError(503, 'temporarily unavailable');
    return withCookies(json({ ok: true, email: row.user_email }), sessionCookie(session), clearChallengeCookie(PUBLIC));
  }

  async function deviceRoute(route: string, b: Record<string, unknown>, req: Request, env: AdminEnv, db: Db, rp: { rpID: string; origin: string }, email: string, now: Date) {
    if (route === 'devices/options') {
      const options = await registrationOptions(env, db, rp, email);
      const cookie = await newChallenge(env, 'dev', options.challenge, email, now, API);
      if (!cookie) return jsonError(503, 'temporarily unavailable');
      return withCookies(json({ ok: true, options }), cookie);
    }
    const st = await challengeOf(req, env, 'dev', now);
    if (!st || st.s !== email || !b.response) return denied();
    const v = await lib.verifyRegistrationResponse({ response: b.response as never, expectedChallenge: st.ch, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: false });
    if (!v.verified || !v.registrationInfo) return denied();
    await saveCredential(db, email, v.registrationInfo, b.deviceLabel, now);
    return withCookies(json({ ok: true }, { status: 201 }), clearChallengeCookie(API));
  }
}

