// Wrapper over Workers Rate Limiting bindings (SIGNIN, MCP, FORMS) with a key function, plus fakes for tests.
// Fails closed: a missing binding or a binding error denies the request unless the caller opts into `failOpen`.

import { jsonError } from '@tpl/core/http';

/** The part of the Workers Rate Limiting binding we use. */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export type KeyFn = (req: Request) => string | Promise<string>;

export interface RateResult {
  allowed: boolean;
  key: string;
  /** Why it was denied: over the limit, no binding, or the binding failed. */
  reason?: 'limited' | 'no_binding' | 'binding_error';
}

export interface LimiterOptions {
  failOpen?: boolean;
}

/** Client address as Cloudflare reports it; one shared bucket when absent (local dev). */
export const ipKey: KeyFn = (req) => req.headers.get('cf-connecting-ip') ?? 'no-ip';

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Per-credential key for /mcp: SHA-256 of the Access JWT (so no token text reaches the limiter), else the IP. */
export const tokenKey: KeyFn = async (req) => {
  const t = req.headers.get('cf-access-jwt-assertion') ?? req.headers.get('authorization');
  if (!t) return ipKey(req);
  return `t:${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).slice(0, 32)}`;
};

/** Build a checker for one binding. `binding` may be undefined (not bound in this environment). */
export function rateLimiter(binding: RateLimitBinding | undefined, keyFn: KeyFn, opts: LimiterOptions = {}) {
  return async (req: Request): Promise<RateResult> => {
    const key = await keyFn(req);
    if (!binding) return { allowed: !!opts.failOpen, key, ...(opts.failOpen ? {} : { reason: 'no_binding' as const }) };
    try {
      const { success } = await binding.limit({ key });
      return success ? { allowed: true, key } : { allowed: false, key, reason: 'limited' };
    } catch (e) {
      console.error('ratelimit: binding error', e instanceof Error ? e.name : 'unknown');
      return opts.failOpen ? { allowed: true, key } : { allowed: false, key, reason: 'binding_error' };
    }
  };
}

/** 429 for a denied request (a missing binding is a server fault: 503). Body carries no internals. */
export function rateLimitedResponse(r: RateResult): Response {
  if (r.reason === 'no_binding' || r.reason === 'binding_error') return jsonError(503, 'temporarily unavailable');
  const res = jsonError(429, 'too many requests');
  res.headers.set('retry-after', '60');
  return res;
}

/** Test fake with the real binding's shape: allows `limit` calls per key, then denies (no time window). */
export function fakeRateLimit(limit: number): RateLimitBinding & { calls: string[] } {
  const counts = new Map<string, number>();
  const calls: string[] = [];
  return {
    calls,
    async limit({ key }) {
      calls.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}

/** Test fake that always allows (no-op). */
export const allowAllRateLimit: RateLimitBinding = { limit: async () => ({ success: true }) };
