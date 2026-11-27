import { JwksCache } from '../src/auth/access.ts';
import type { AdminEnv } from '../src/env.ts';

const subtle = crypto.subtle;
export const b64u = (b: Uint8Array | ArrayBuffer): string => {
  let s = '';
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const b64uLen = (t: string): number => atob(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '=')).length;
export const jsonB64u = (o: unknown): string => b64u(new TextEncoder().encode(JSON.stringify(o)));
const enc = jsonB64u;

export const TEAM = 'acme.cloudflareaccess.com';
export const AUD = 'aud-admin-0123456789';
export const AUD_MCP = 'aud-mcp-0123456789';
export const NOW_MS = Date.UTC(2026, 10, 26, 12, 0, 0);
export const NOW_S = NOW_MS / 1000;

export interface TestKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string };
}

export async function makeKey(kid = 'k1'): Promise<TestKey> {
  const pair = (await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicJwk = { ...(await subtle.exportKey('jwk', pair.publicKey)), kid, alg: 'RS256', use: 'sig' } as JsonWebKey & { kid: string };
  return { kid, privateKey: pair.privateKey, publicJwk };
}

export async function sign(key: TestKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const input = `${enc({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header })}.${enc(claims)}`;
  const sig = await subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(input));
  return `${input}.${b64u(sig)}`;
}

/** Valid claims for the admin audience at NOW_S; override any field. */
export const claims = (over: Record<string, unknown> = {}) => ({
  iss: `https://${TEAM}`,
  aud: [AUD],
  email: 'Jerry@Example.test',
  iat: NOW_S - 10,
  nbf: NOW_S - 10,
  exp: NOW_S + 3600,
  ...over,
});

/** A key cache whose "network" is a list of keys you can change, with a fetch counter. No real network. */
export function fakeJwks(initial: TestKey[]) {
  const state = { keys: initial.map((k) => k.publicJwk), fetches: 0, urls: [] as string[], fail: false };
  const cache = new JwksCache(async (url) => {
    state.fetches++;
    state.urls.push(url);
    if (state.fail) throw new Error('boom: secret-network-detail');
    return { keys: state.keys };
  });
  return { cache, state };
}

export const accessEnv = (over: Partial<AdminEnv> = {}): AdminEnv =>
  ({
    VERSION: '1.0.0',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ACCESS_AUD_MCP: AUD_MCP,
    ADMIN_HOSTS: 'admin.example.test',
    ASSETS: { fetch: async () => new Response('asset') },
    ...over,
  }) as unknown as AdminEnv;

export const ctx = {} as ExecutionContext;

export const req = (path: string, init: RequestInit & { token?: string } = {}): Request => {
  const { token, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (token) headers.set('cf-access-jwt-assertion', token);
  return new Request(`https://admin.example.test${path}`, { ...rest, headers });
};

/** Fresh in-memory database with the real migrations, loaded from the Phase D stand-in (typed loosely: it is a Node-only module). */
export interface TestSql {
  prepare(q: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] };
}
export async function freshDb(): Promise<{ db: import('../src/auth/db.ts').Db; sql: TestSql; addItem: () => { key: number } }> {
  const root = new URL('../../../database/test/', (import.meta as unknown as { url: string }).url).pathname;
  const mod = (await import(/* @vite-ignore */ `${root}helpers.ts`)) as { fresh: () => { db: never; sql: TestSql }; addItem: (sql: TestSql) => { key: number } };
  const t = mod.fresh();
  return { db: t.db, sql: t.sql, addItem: () => mod.addItem(t.sql) };
}
