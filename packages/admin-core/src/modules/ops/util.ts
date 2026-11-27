import { jsonError } from '../../data.ts';

/** Injectable clock and fetch. Tests replace the fields; production uses the globals (looked up per call, so stubs work). */
export const deps = {
  now: (): Date => new Date(),
  fetch: (input: string, init?: RequestInit): Promise<Response> => globalThis.fetch(input, init),
  /** Per-request timeout for outgoing calls (site health probes, Cloudflare GraphQL). */
  timeoutMs: 5000,
};

export const utcDate = (d: Date): string => d.toISOString().slice(0, 10);
export const isoDaysAgo = (now: Date, days: number): string => new Date(now.getTime() - days * 86400000).toISOString();
export const dateDaysAgo = (now: Date, days: number): string => utcDate(new Date(now.getTime() - days * 86400000));

/** Second lock after index.ts: an actor is required and only the listed methods pass. Null = allowed. */
export function guard(req: Request, actor: string | null, methods: readonly string[]): Response | null {
  if (!actor) return jsonError(401, 'unauthorized');
  if (!methods.includes(req.method)) return jsonError(405, 'method not allowed');
  return null;
}

/** fetch with a hard timeout that also works when the (mock) fetch ignores the abort signal. */
export async function fetchTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  const ctl = new AbortController();
  let timer: number | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => {
      ctl.abort();
      rej(new Error('timeout'));
    }, deps.timeoutMs);
  });
  try {
    return await Promise.race([deps.fetch(url, { ...init, signal: ctl.signal }), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Run a read that may hit a missing/empty table; a failure becomes the fallback instead of a 500. */
export async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.warn('ops: section failed', e instanceof Error ? e.message : 'unknown');
    return fallback;
  }
}
