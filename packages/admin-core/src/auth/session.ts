// Signed cookies for passkey mode. A cookie is checked by its HMAC-SHA256 signature and expiry only: zero D1 queries.
// (identity.ts adds a revocation lookup for gated /api requests; see standards/AUTH.md.)
// Format: base64url(JSON payload) "." base64url(HMAC(SESSION_SECRET, purpose + "." + payload)).
// `purpose` separates session cookies from challenge cookies so one can never be replayed as the other.

export const SESSION_COOKIE = '__Secure-admin_session';
export const CHALLENGE_COOKIE = '__Secure-admin_challenge';
export const SESSION_TTL_S = 7 * 86400;
export const CHALLENGE_TTL_S = 120;
const MIN_SECRET_CHARS = 32;
const MAX_COOKIE_CHARS = 2048;

export type Purpose = 'session' | 'challenge';

export interface SessionPayload {
  v: 1;
  /** Signed-in person (email). */
  u: string;
  /** Credential id of the passkey that signed in. */
  c: string;
  /** Expiry, unix seconds. */
  exp: number;
}

const enc = new TextEncoder();
const b64u = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (t: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/.test(t)) throw new Error('bad base64url');
  return Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
};

const keys = new Map<string, Promise<CryptoKey>>();
/** HMAC key from SESSION_SECRET; null (fail closed) when the secret is missing, short or a placeholder. */
function hmacKey(secret: string | undefined): Promise<CryptoKey> | null {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_CHARS || secret.startsWith('REPLACE')) return null;
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    if (keys.size > 4) keys.clear();
    keys.set(secret, k);
  }
  return k;
}

/** Sign any JSON payload for a purpose. Returns null when the secret is unusable. */
export async function signValue(secret: string | undefined, purpose: Purpose, payload: object): Promise<string | null> {
  const key = hmacKey(secret);
  if (!key) return null;
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await key, enc.encode(`${purpose}.${body}`));
  return `${body}.${b64u(new Uint8Array(sig))}`;
}

/** The payload when the signature is valid for this purpose (HMAC verify is constant-time); expiry is the caller's check. */
export async function openValue<T extends { exp: number }>(secret: string | undefined, purpose: Purpose, value: string | null | undefined, nowMs: number): Promise<T | null> {
  try {
    const key = hmacKey(secret);
    if (!key || !value || value.length > MAX_COOKIE_CHARS) return null;
    const parts = value.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const ok = await crypto.subtle.verify('HMAC', await key, unb64u(parts[1]), enc.encode(`${purpose}.${parts[0]}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(unb64u(parts[0]))) as T;
    if (!payload || typeof payload.exp !== 'number' || !(payload.exp > nowMs / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function signSession(secret: string | undefined, who: { email: string; credentialId: string }, nowMs = Date.now()): Promise<string | null> {
  const payload: SessionPayload = { v: 1, u: who.email, c: who.credentialId, exp: Math.floor(nowMs / 1000) + SESSION_TTL_S };
  return signValue(secret, 'session', payload);
}

/** Session from a request's cookies, or null. Touches no database. */
export async function sessionOf(req: Request, secret: string | undefined, nowMs = Date.now()): Promise<SessionPayload | null> {
  const p = await openValue<SessionPayload>(secret, 'session', readCookie(req, SESSION_COOKIE), nowMs);
  return p && p.v === 1 && typeof p.u === 'string' && p.u && typeof p.c === 'string' && p.c ? p : null;
}

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export const sessionCookie = (value: string): string => `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_S}`;
export const clearSessionCookie = (): string => `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
export const challengeCookie = (value: string, path: string): string => `${CHALLENGE_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=${path}; Max-Age=${CHALLENGE_TTL_S}`;
export const clearChallengeCookie = (path: string): string => `${CHALLENGE_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=${path}; Max-Age=0`;
