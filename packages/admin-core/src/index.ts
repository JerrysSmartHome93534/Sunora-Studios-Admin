import { ROBOTS_DISALLOW_ALL } from '@tpl/core/csp';
import { jsonError } from '@tpl/core/http';
import type { JwksCache } from './auth/access.ts';
import { withAdminHeaders } from './auth/headers.ts';
import { identify } from './auth/identity.ts';
import { isCrossSiteWrite } from './auth/origin.ts';
import { passkeyModule, type PasskeyDeps } from './auth/passkey/routes.ts';
import type { AdminEnv } from './env.ts';
import { health } from './health.ts';
import { runChain, type AdminModule } from './modules.ts';
import { opsModules } from './modules/ops/index.ts';
import { createContentModules, processPurgeJobs } from './modules/content/index.ts';
import type { NotFoundSource } from './modules/content/index.ts';
import { audienceModules, notFoundSuggestions } from './modules/audience/index.ts';
import { mcpModule } from './mcp/index.ts';

export type { AdminEnv } from './env.ts';
export { runChain, type AdminModule } from './modules.ts';
export { withAdminHeaders } from './auth/headers.ts';

export { scheduled, registerAdminJobs } from './jobs.ts';

/** The redirects editor's 404 source: Analytics Engine misses for one site, from the audience module. */
const analyticsNotFound: NotFoundSource = async (site, limit, env) => (await notFoundSuggestions(env, fetch, 200)).filter((r) => r.site === site.site_code).slice(0, limit);

/** Every /api module. The MCP tools call exactly this chain in-process, so one set of rules covers both doors. */
const apiChain: readonly AdminModule[] = [health, ...opsModules, ...createContentModules({ notFoundSource: analyticsNotFound }), ...audienceModules];

/** The API chain plus POST /mcp (the Claude connector). */
export const defaultChain: readonly AdminModule[] = [...apiChain, mcpModule(apiChain)];

export interface HandleOptions {
  chain?: readonly AdminModule[];
  /** Tests: injected clock (ms), key cache and WebAuthn library. */
  nowMs?: number;
  jwks?: JwksCache;
  passkey?: PasskeyDeps;
  /** false: do not send due purges after a write (tests that count waitUntil calls). Default on. */
  purgeAfterWrite?: boolean;
}

const isGated = (p: string): boolean => p === '/api' || p.startsWith('/api/') || p === '/mcp' || p.startsWith('/mcp/');

/**
 * Handle a request through the module chain; null means "not ours, serve the static app".
 *  - /api/* and /mcp need a verified identity (401 otherwise); /mcp is checked against the MCP audience.
 *  - Writes to /api or /mcp whose Origin is not an admin host are refused (403 cross_site_request).
 *  - /public/health and the rest of /public/* carry no identity; modules there must be read-only or token-protected.
 * Every response from here carries the admin security headers and `X-Robots-Tag: noindex, nofollow`.
 */
export async function handle(req: Request, env: AdminEnv, ctx: ExecutionContext, chain: readonly AdminModule[] = defaultChain, opts: HandleOptions = {}): Promise<Response | null> {
  try {
    const res = await route(req, env, ctx, chain, opts);
    return res ? withAdminHeaders(res) : null;
  } catch (e) {
    // Detail goes to the log only; the body never carries library or exception text.
    console.error('admin: unhandled error', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown');
    return withAdminHeaders(jsonError(500, 'internal error'));
  }
}

const isWrite = (req: Request): boolean => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

/**
 * After a successful write, send the purge jobs it queued (and any others now due) in the background, so a publish is
 * live within seconds even with no cron. The cron (when configured) stays the retry for failures. Cost when nothing
 * is pending: one indexed SELECT.
 */
function sendDuePurges(env: AdminEnv, ctx: ExecutionContext): void {
  if (typeof ctx?.waitUntil !== 'function') return;
  ctx.waitUntil(
    processPurgeJobs(env as Parameters<typeof processPurgeJobs>[0]).then(
      () => undefined,
      (e: unknown) => console.error('purge after write failed', e instanceof Error ? e.message : 'unknown'),
    ),
  );
}

async function route(req: Request, env: AdminEnv, ctx: ExecutionContext, chain: readonly AdminModule[], opts: HandleOptions): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const modules = env.AUTH_MODE === 'passkey' ? [passkeyModule(opts.passkey), ...chain] : chain;

  if (pathname === '/robots.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
    return new Response(ROBOTS_DISALLOW_ALL, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }

  if (isGated(pathname)) {
    // Cross-site writes are refused before any key fetch or identity work.
    // /mcp too: a browser holding an Access cookie must not be able to drive tools from another site.
    if (isCrossSiteWrite(req, env)) return jsonError(403, 'cross_site_request');
    const who = await identify(req, env, { audience: pathname.startsWith('/mcp') ? 'mcp' : 'admin', nowMs: opts.nowMs, jwks: opts.jwks });
    if (!who.ok) {
      console.warn('auth: refused', pathname, who.reason);
      return jsonError(401, 'unauthorized');
    }
    const res = (await runChain(modules, req, env, ctx, who.identity)) ?? jsonError(404, 'not found');
    if (isWrite(req) && res.status < 400 && opts.purgeAfterWrite !== false) sendDuePurges(env, ctx);
    return res;
  }

  if (pathname.startsWith('/public/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !pathname.startsWith('/public/auth/')) return jsonError(405, 'method not allowed');
    return (await runChain(modules, req, env, ctx, null)) ?? jsonError(404, 'not found');
  }
  return null;
}
