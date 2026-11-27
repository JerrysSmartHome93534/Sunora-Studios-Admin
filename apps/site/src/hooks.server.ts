// Every request goes through the router (lib/server/router.ts); this file only connects it to SvelteKit and the edge cache.
//
// Edge cache: a plain page GET is answered from `caches.default` when stored, else rendered from D1 and stored with
// its Cache-Tag header. Purge by tag (zone API) clears the tagged entries. See the notes in docs/SITE_WORKER.md.
import { env as workerEnv, waitUntil } from 'cloudflare:workers';
import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import type { SiteEnv } from './lib/server/env.ts';
import { cacheKey, handleRequest } from './lib/server/router.ts';

// Svelte's DOM typings shadow the Workers `CacheStorage`, which has `default`.
const edge = (): Cache => (caches as unknown as { default: Cache }).default;

export const handle: Handle = async ({ event, resolve }) => {
  const env = workerEnv as unknown as SiteEnv;
  const key = cacheKey(event.request);
  if (key) {
    const hit = await edge().match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set('x-edge-cache', 'HIT');
      return res;
    }
  }

  let out;
  try {
    out = await handleRequest(event.request, env);
  } catch (e) {
    console.error('site: request failed', event.url.pathname, e instanceof Error ? e.name : 'error');
    return new Response('The site is briefly unavailable. Please try again in a minute.', { status: 503, headers: { 'retry-after': '60', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } });
  }

  let res: Response;
  if (out.kind === 'response') res = out.response;
  else {
    event.locals.view = out.built.view;
    const rendered = await resolve(event, { transformPageChunk: ({ html }) => html.replace('%lang%', out.built.view.locale) });
    res = new Response(rendered.body, { status: out.built.status, headers: rendered.headers });
    for (const [k, v] of out.headers) res.headers.set(k, v);
    res.headers.set('content-type', 'text/html; charset=utf-8');
  }
  if (key && out.cache && (res.status === 200 || res.status === 301)) waitUntil(edge().put(key, res.clone()));
  return res;
};

// Crashes only: 404s are answered by the router and are not errors.
export const handleError: HandleServerError = ({ error, event }) => {
  console.error('site: unhandled error', event.url.pathname, error instanceof Error ? error.name : 'error');
};
