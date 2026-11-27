// Cloudflare Access JWT check (standards/AUTH.md, mode "access"). Model: Armando workers/admin/src/access.ts.
// Access puts an RS256 JWT in `Cf-Access-Jwt-Assertion` on every request it lets through. This file checks it
// against the team's published keys, the application's audience tag, the team as issuer, and its times.
// It never throws: every failure is `{ ok: false, reason }`, and anything missing means every request is refused.

export type AccessAudience = 'admin' | 'mcp';

export type AccessFailReason =
  | 'not_configured' // team domain or audience missing / placeholder / malformed: fail closed
  | 'localhost_not_demo' // *.localhost team domain without DEMO=1
  | 'no_token'
  | 'malformed'
  | 'bad_alg'
  | 'unknown_kid'
  | 'keys_unavailable'
  | 'bad_signature'
  | 'bad_issuer'
  | 'bad_audience'
  | 'expired'
  | 'not_yet_valid'
  | 'no_identity';

export type AccessResult =
  | { ok: true; identity: string; kind: 'user' | 'service'; claims: AccessClaims }
  | { ok: false; reason: AccessFailReason };

export interface AccessClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  email?: string;
  common_name?: string;
  [k: string]: unknown;
}

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ACCESS_AUD_MCP?: string;
  /** "1" only in demo builds (config-apply --demo); allows an http JWKS from a *.localhost team domain. */
  DEMO?: string;
  /** Demo only: port of tools/dev-access.mjs (default 8799). */
  DEV_ACCESS_PORT?: string;
}

export const DEV_ACCESS_PORT = 8799;
export const KEY_CACHE_MS = 10 * 60 * 1000;
/** An unknown kid forces one refetch, but not more often than this (stops a flood of random kids from hammering Access). */
export const UNKNOWN_KID_REFETCH_MS = 10 * 1000;
export const NBF_SKEW_S = 60;
const MAX_TOKEN_CHARS = 8192;
const PLACEHOLDER = /^REPLACE/;
const FETCH_TIMEOUT_MS = 3000;

type Jwk = JsonWebKey & { kid?: string };
export type FetchKeys = (certsUrl: string) => Promise<{ keys: Jwk[] }>;

const networkKeys: FetchKeys = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`certs status ${res.status}`);
  return (await res.json()) as { keys: Jwk[] };
};

/** In-memory JWKS cache keyed by certs URL, then kid. One per isolate by default; tests make their own. */
export class JwksCache {
  private entries = new Map<string, { at: number; keys: Map<string, Jwk> }>();
  private readonly fetchKeys: FetchKeys;
  constructor(fetchKeys: FetchKeys = networkKeys) {
    this.fetchKeys = fetchKeys;
  }

  private async load(url: string, now: number): Promise<Map<string, Jwk>> {
    const { keys } = await this.fetchKeys(url);
    const map = new Map<string, Jwk>();
    for (const k of Array.isArray(keys) ? keys : []) if (k && k.kty === 'RSA' && typeof k.kid === 'string') map.set(k.kid, k);
    this.entries.set(url, { at: now, keys: map });
    return map;
  }

  /** The key for `kid`: cached for 10 minutes; an unknown kid refetches once (rate-limited). null when not found. */
  async get(url: string, kid: string, now: number): Promise<Jwk | null> {
    const hit = this.entries.get(url);
    if (!hit || now - hit.at >= KEY_CACHE_MS || now < hit.at) {
      return (await this.load(url, now)).get(kid) ?? null;
    }
    const known = hit.keys.get(kid);
    if (known) return known;
    if (now - hit.at < UNKNOWN_KID_REFETCH_MS) return null;
    return (await this.load(url, now)).get(kid) ?? null;
  }

  clear(): void {
    this.entries.clear();
  }
}

const defaultCache = new JwksCache();

const b64urlBytes = (part: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) throw new Error('bad base64url');
  const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJson = (part: string): Record<string, unknown> => {
  const v: unknown = JSON.parse(new TextDecoder().decode(b64urlBytes(part)));
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
  return v as Record<string, unknown>;
};

export const isLocalhostTeam = (team: string): boolean => /(^|\.)localhost$/.test(team);

/** Normalise `ACCESS_TEAM_DOMAIN` (a bare host; a pasted scheme or trailing slash is tolerated). null if unusable. */
function teamHost(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const h = raw.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase();
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) || h === 'localhost' ? h : null;
}

export const issuerOf = (team: string): string => `https://${team}`;

/** Where the keys live. Always https, except demo mode with a *.localhost team (the local dev-access server). */
function certsUrl(team: string, env: AccessEnv): string {
  if (isLocalhostTeam(team)) {
    const port = /^\d{2,5}$/.test(env.DEV_ACCESS_PORT ?? '') ? env.DEV_ACCESS_PORT : String(DEV_ACCESS_PORT);
    return `http://${team}:${port}/cdn-cgi/access/certs`;
  }
  return `https://${team}/cdn-cgi/access/certs`;
}

/** Who made the request: the user's email, or `service:<common_name>` for an Access service token. */
export function identityOf(c: AccessClaims): { identity: string; kind: 'user' | 'service' } | null {
  if (typeof c.email === 'string' && c.email.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(c.email)) {
    return { identity: c.email.toLowerCase(), kind: 'user' };
  }
  if (typeof c.common_name === 'string' && c.common_name.length > 0 && c.common_name.length <= 200 && /^[\w.@:-]+$/.test(c.common_name)) {
    return { identity: `service:${c.common_name}`, kind: 'service' };
  }
  return null;
}

export interface VerifyOptions {
  audience: AccessAudience;
  /** Injected clock (ms) for tests. */
  nowMs?: number;
  /** Injected key cache for tests. */
  jwks?: JwksCache;
}

const fail = (reason: AccessFailReason): AccessResult => ({ ok: false, reason });

/** Verify the Access JWT of a request for the given audience (`ACCESS_AUD` for admin paths, `ACCESS_AUD_MCP` for /mcp). */
export async function verifyAccess(req: Request, env: AccessEnv, opts: VerifyOptions): Promise<AccessResult> {
  try {
    const team = teamHost(env.ACCESS_TEAM_DOMAIN);
    const expectedAud = opts.audience === 'mcp' ? env.ACCESS_AUD_MCP : env.ACCESS_AUD;
    if (!team || typeof expectedAud !== 'string' || !expectedAud || PLACEHOLDER.test(expectedAud)) return fail('not_configured');
    if (isLocalhostTeam(team) && env.DEMO !== '1') return fail('localhost_not_demo');

    const token = req.headers.get('cf-access-jwt-assertion');
    if (!token) return fail('no_token');
    if (token.length > MAX_TOKEN_CHARS) return fail('malformed');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((p) => !p)) return fail('malformed');
    const [h, p, s] = parts as [string, string, string];

    let header: Record<string, unknown>;
    let payload: AccessClaims;
    let signature: Uint8Array<ArrayBuffer>;
    try {
      header = b64urlJson(h);
      payload = b64urlJson(p) as AccessClaims;
      signature = b64urlBytes(s);
    } catch {
      return fail('malformed');
    }
    if (header.alg !== 'RS256') return fail('bad_alg');
    if (typeof header.kid !== 'string' || !header.kid) return fail('unknown_kid');

    const now = opts.nowMs ?? Date.now();
    let jwk: Jwk | null;
    try {
      jwk = await (opts.jwks ?? defaultCache).get(certsUrl(team, env), header.kid, now);
    } catch (e) {
      console.error('access: could not load signing keys', e instanceof Error ? e.message : 'unknown');
      return fail('keys_unavailable');
    }
    if (!jwk) return fail('unknown_kid');

    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(`${h}.${p}`));
    if (!valid) return fail('bad_signature');

    if (payload.iss !== issuerOf(team)) return fail('bad_issuer');
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(expectedAud)) return fail('bad_audience');
    const nowS = now / 1000;
    if (typeof payload.exp !== 'number' || !(payload.exp > nowS)) return fail('expired');
    if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > nowS + NBF_SKEW_S)) return fail('not_yet_valid');

    const who = identityOf(payload);
    if (!who) return fail('no_identity');
    return { ok: true, identity: who.identity, kind: who.kind, claims: payload };
  } catch (e) {
    console.error('access: verification error', e instanceof Error ? e.name : 'unknown');
    return fail('malformed');
  }
}
