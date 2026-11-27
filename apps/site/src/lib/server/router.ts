// The site Worker's request logic, free of SvelteKit so it can be tested against the D1 stand-in:
//   host -> site, locale from the path, then robots/sitemap/feeds/search/forms/preview/pages, redirects, the 404.
// HTML pages come back as a Built page (the Svelte layer renders it); everything else comes back as a Response.
// Every outcome carries its own headers: security headers, CSP, Cache-Tag and Cache-Control (CONTENT_MODEL.md section 7).

import { buildSiteCsp, DATA_CSP, SECURITY_HEADERS } from '@tpl/core/csp';
import { jsonError, json } from '@tpl/core/http';
import { rateLimiter, rateLimitedResponse } from '@tpl/admin-core/auth/ratelimit';
import { cleanBlocks, draftData, isLocalMediaHost, liveData, LOCAL_MEDIA_PREFIX, type CollectionRow, type ItemRow } from './content.ts';
import { numVar, type SiteEnv } from './env.ts';
import { FEED_FILES, FEED_TYPES, renderFeed, type FeedEntry } from './feeds.ts';
import { submitForm, ipKey } from './forms.ts';
import { sampleNotFound } from './notfound.ts';
import { cacheTtl, collectionPage, itemPage, notFoundPage, parseShared, searchPage, sharedStmts, siteNameOf, baseTags, MAX_TAGS, type Built, type RenderCtx, type Shared } from './pages.ts';
import { previewItem } from './preview.ts';
import { robotsTxt, sitemapIndexXml, sitemapXml, type SitemapRow } from './seo.ts';
import { SEARCH_MAX_Q, searchSite } from './search.ts';
import { baseUrl, localeOfPath, siteForHost, type SiteInfo } from './site.ts';

export interface Deps {
  now?: Date;
  random?: () => number;
  fetch?: typeof fetch;
  /** Tests: URLs per sitemap file (default SITEMAP_PAGE). */
  sitemapPageSize?: number;
}

/** URLs per sitemap file (the protocol allows 50,000; kept small so one file stays cheap to build). */
export const SITEMAP_PAGE = 5000;
/** Most URLs listed in all (index + pages). */
const SITEMAP_MAX = 50_000;

export type Outcome =
  | { kind: 'response'; response: Response; cache: boolean }
  /** An HTML page for the Svelte layer; `headers` are the final security, CSP, robots and cache headers. */
  | { kind: 'page'; built: Built; site: SiteInfo; headers: Headers; cache: boolean };

const SHORT_TTL = 3600;

const withHeaders = (res: Response, h: Headers): Response => {
  for (const [k, v] of h) res.headers.set(k, v);
  return res;
};

function secureHeaders(site: SiteInfo | null, noindex: boolean): Headers {
  const h = new Headers(SECURITY_HEADERS);
  if (noindex || (site && (!site.is_launched || site.is_preview))) h.set('X-Robots-Tag', 'noindex, nofollow');
  return h;
}

/** Edge-cache headers: long s-maxage (purged by Cache-Tag on publish), a short browser max-age. */
export function cacheHeaders(env: SiteEnv, tags: string[], ttl: number = cacheTtl(env)): Record<string, string> {
  return { 'Cache-Control': `public, max-age=60, s-maxage=${ttl}`, 'Cache-Tag': [...new Set(tags)].slice(0, MAX_TAGS).join(',') };
}
const NO_STORE = { 'Cache-Control': 'private, no-store' };

function plain(site: SiteInfo | null, body: string, status: number, type = 'text/plain; charset=utf-8', extra: Record<string, string> = NO_STORE): Response {
  const h = secureHeaders(site, true);
  h.set('Content-Security-Policy', DATA_CSP);
  return withHeaders(new Response(body, { status, headers: { 'content-type': type } }), new Headers([...h, ...Object.entries(extra)]));
}

/** Data response (XML, JSON, text) with the security headers and a restrictive CSP. */
function data(site: SiteInfo, body: string, type: string, extra: Record<string, string>, cache: boolean): Outcome {
  return { kind: 'response', response: plain(site, body, 200, type, extra), cache };
}

function cspFor(env: SiteEnv, site: SiteInfo, built: Built, origins: readonly string[]): string {
  const mediaHost = env.MEDIA_HOST || site.host_primary;
  try {
    return buildSiteCsp({ mediaHost, scriptOrigins: origins, webAnalytics: !!site.rum_site_tag, turnstile: built.turnstile });
  } catch {
    return buildSiteCsp({ mediaHost: site.host_primary, scriptOrigins: [], turnstile: built.turnstile });
  }
}

/** Final headers of an HTML page: security, CSP, robots, and cache (public + Cache-Tag, or private no-store). */
export function pageHeaders(env: SiteEnv, site: SiteInfo, built: Built, origins: readonly string[] = [], status = built.status): Headers {
  const h = secureHeaders(site, built.noindex);
  h.set('Content-Security-Policy', cspFor(env, site, built, origins));
  const cache = built.cacheable && status === 200 ? cacheHeaders(env, built.tags) : { ...NO_STORE };
  for (const [k, v] of Object.entries(cache)) h.set(k, v);
  if (!built.cacheable) h.set('Referrer-Policy', 'no-referrer');
  return h;
}

const pageOutcome = (env: SiteEnv, site: SiteInfo, built: Built, shared: Shared, headerOverride?: Headers): Outcome => ({
  kind: 'page',
  built,
  site,
  headers: headerOverride ?? pageHeaders(env, site, built, shared.settings.code_injection_script_origins),
  cache: built.cacheable && built.status === 200,
});

/** Whether a request may be answered from, and stored in, the edge cache: plain page GETs with at most ?page=N. */
export function cacheKey(request: Request): string | null {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  const p = url.pathname;
  if (p === '/health' || p.startsWith('/api/') || p.startsWith('/preview/') || /\/search\/?$/.test(p)) return null;
  const params = [...url.searchParams];
  if (params.length > 1 || params.some(([k, v]) => k !== 'page' || !/^\d{1,5}$/.test(v))) return null;
  return `${url.origin}${p}${url.search}`;
}

const idOf = (v: unknown): string => String(v);

// ---------------------------------------------------------------------------------------------------------------

export async function handleRequest(request: Request, env: SiteEnv, deps: Deps = {}): Promise<Outcome> {
  const url = new URL(request.url);
  const path = url.pathname;
  const now = deps.now ?? new Date();

  if (path === '/health') return { kind: 'response', response: withHeaders(json({ ok: true, version: env.VERSION ?? 'dev', template: env.TEMPLATE_VERSION ?? null }), secureHeaders(null, true)), cache: false };

  const site = await siteForHost(env.DB, url.hostname, now.getTime());
  if (!site) return { kind: 'response', response: plain(null, 'Not found', 404), cache: false };

  const isPost = request.method === 'POST';
  if (isPost && path.startsWith('/api/forms/')) return { kind: 'response', response: withHeaders(await submitForm(request, url, env, site, path.slice('/api/forms/'.length).replace(/\/$/, ''), deps.fetch ? { fetch: deps.fetch } : {}), secureHeaders(site, true)), cache: false };
  if (request.method !== 'GET' && request.method !== 'HEAD') return { kind: 'response', response: plain(site, 'Method not allowed', 405, 'text/plain; charset=utf-8', { ...NO_STORE, Allow: 'GET, HEAD' }), cache: false };

  const { locale, prefix, rest } = localeOfPath(site, path);
  const base = baseUrl(site, url);
  const siteTag = `site:${site.code}`;

  if (path.startsWith(`${LOCAL_MEDIA_PREFIX}/`) && isLocalMediaHost(env.MEDIA_HOST)) return serveLocalMedia(env, site, path.slice(LOCAL_MEDIA_PREFIX.length + 1));

  if (path === '/robots.txt') return data(site, robotsTxt(base, site.is_launched && !site.is_preview), 'text/plain; charset=utf-8', cacheHeaders(env, [siteTag], Math.min(cacheTtl(env), SHORT_TTL)), true);
  const smPage = path === '/sitemap.xml' ? 'root' : path === '/sitemap-index.xml' ? 'index' : /^\/sitemap-(\d{1,3})\.xml$/.exec(path)?.[1];
  if (smPage) {
    const r = await sitemap(env, site, base, smPage === 'root' || smPage === 'index' ? smPage : Number(smPage), deps.sitemapPageSize ?? SITEMAP_PAGE);
    if (r) return r;
  }
  if (path === '/api/search') return apiSearch(request, url, env, site);

  if (path.startsWith('/preview/')) return preview(env, site, url, now);

  const feedMatch = /^(.*\/)(feed\.xml|atom\.xml|feed\.json)$/.exec(path);
  if (feedMatch) {
    const r = await feed(env, site, url, base, feedMatch[1]!, FEED_FILES[feedMatch[2]!]!);
    if (r) return r;
  }

  const mk = async (loc: string, pre: string, extra: D1PreparedStatement[] = []) => {
    const res = await env.DB.batch<Record<string, unknown>>([...sharedStmts(env.DB, site, loc), ...extra]);
    const ctx: RenderCtx = { env, site, url, locale: loc, prefix: pre, base, shared: parseShared(res.slice(0, 3).map((x) => x.results)), now };
    return { ctx, extra: res.slice(3).map((x) => x.results) };
  };

  if (rest === '/search' || rest === '/search/') return searchPageOutcome(request, url, env, site, await mk(locale, prefix).then((m) => m.ctx));

  // Everything else is content: a missing trailing slash is fixed first (a dotted last segment is a file, not a page).
  if (!path.endsWith('/') && !/\.[^/]+$/.test(path.split('/').pop() ?? '')) {
    return { kind: 'response', response: withHeaders(new Response(null, { status: 301, headers: { location: `${path}/${url.search}` } }), new Headers({ 'Cache-Control': 'public, max-age=3600' })), cache: false };
  }

  const { ctx, extra } = await mk(locale, prefix, [
    env.DB.prepare("SELECT i.*, c.collection_code FROM content_item i LEFT JOIN collection c ON c.collection_key = i.collection_key WHERE i.site_key = ? AND i.path = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL").bind(site.site_key, path),
    env.DB.prepare('SELECT to_path_or_url, http_status FROM site_redirect WHERE site_key = ? AND from_path = ? AND deleted_at_utc IS NULL').bind(site.site_key, path),
  ]);
  const itemRow = (extra[0] as unknown as ItemRow[])[0];
  const redirectRow = extra[1]![0] as { to_path_or_url: string; http_status: number } | undefined;

  if (itemRow) {
    const sent = url.searchParams.get('sent') === '1' ? 'sent' : url.searchParams.get('error') === '1' ? 'error' : '';
    return pageOutcome(env, site, await itemPage(ctx, itemRow, liveData(itemRow), { formResult: sent }), ctx.shared);
  }

  const col = ctx.shared.collections.find((c) => c.path_prefix === rest);
  if (col) {
    const built = await collectionPage(ctx, col, null);
    if (built) return pageOutcome(env, site, built, ctx.shared);
  } else {
    const tagMatch = ctx.shared.collections.find((c) => rest.startsWith(`${c.path_prefix}tag/`));
    if (tagMatch) {
      const slug = rest.slice(`${tagMatch.path_prefix}tag/`.length).replace(/\/$/, '');
      const tag = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
        ? await env.DB.prepare('SELECT slug, display FROM tag WHERE collection_key = ? AND locale_code = ? AND slug = ? AND deleted_at_utc IS NULL').bind(tagMatch.collection_key, locale, slug).first<{ slug: string; display: string }>()
        : null;
      if (tag) {
        const built = await collectionPage(ctx, tagMatch, tag);
        if (built) return pageOutcome(env, site, built, ctx.shared);
      }
    }
  }

  // A target the browser would read as another host ("//x", "/\\x") is never sent, whatever the row says.
  if (redirectRow && safeRedirectTarget(redirectRow.to_path_or_url)) {
    const to = redirectRow.to_path_or_url;
    const status = [301, 302, 307, 308].includes(redirectRow.http_status) ? redirectRow.http_status : 301;
    const h = new Headers({ ...cacheHeaders(env, [siteTag, `locale:${locale}`], Math.min(cacheTtl(env), SHORT_TTL)), ...Object.fromEntries(secureHeaders(site, false)) });
    return { kind: 'response', response: withHeaders(new Response(null, { status, headers: { location: to } }), h), cache: true };
  }

  // 404: themed page, written to Analytics Engine (sampled), never to D1.
  sampleNotFound(env.VISITS, numVar(env.NOTFOUND_SAMPLE_RATE, 0.1, 0, 1), { path, siteCode: site.code, referer: request.headers.get('referer'), isTest: site.is_preview }, deps.random);
  return pageOutcome(env, site, notFoundPage(ctx), ctx.shared);
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * /sitemap.xml: the URL set while everything fits in one file, else a sitemap index. /sitemap-index.xml: always the
 * index. /sitemap-<n>.xml: page n of the URL set (alternates still see every translation). Unknown page: not ours (404).
 */
async function sitemap(env: SiteEnv, site: SiteInfo, base: string, which: 'root' | 'index' | number, pageSize: number): Promise<Outcome | null> {
  const r = await env.DB
    .prepare(`SELECT content_item_uuid AS uuid, translation_uuid, locale_code AS locale, path, published_at_utc AS lastmod FROM content_item WHERE site_key = ? AND status_code = 'published' AND deleted_at_utc IS NULL AND is_noindex = 0 ORDER BY locale_code, path LIMIT ${SITEMAP_MAX}`)
    .bind(site.site_key)
    .all<SitemapRow>();
  const pages = Math.max(1, Math.ceil(r.results.length / pageSize));
  if (typeof which === 'number' && (which < 1 || which > pages)) return null;
  const cols = await env.DB.prepare('SELECT collection_code FROM collection WHERE site_key = ? AND deleted_at_utc IS NULL').bind(site.site_key).all<{ collection_code: string }>();
  // Any publish clears kind:<kind> or collection:<code>, so the sitemap (lastmod) never lags behind a re-publish.
  const tags = [`site:${site.code}`, 'kind:home', 'kind:page', 'kind:landing', 'kind:entry', ...cols.results.map((c) => `collection:${c.collection_code}`)];
  const xml =
    which === 'index' || (which === 'root' && pages > 1)
      ? sitemapIndexXml(base, pages, r.results.reduce<string | null>((m, x) => (x.lastmod && (!m || x.lastmod > m) ? x.lastmod : m), null))
      : which === 'root'
        ? sitemapXml(base, r.results, site.default_locale)
        : sitemapXml(base, r.results.slice((which - 1) * pageSize, which * pageSize), site.default_locale, r.results);
  return data(site, xml, 'application/xml; charset=utf-8', cacheHeaders(env, tags), true);
}

async function feed(env: SiteEnv, site: SiteInfo, url: URL, base: string, dir: string, format: 'rss' | 'atom' | 'json'): Promise<Outcome | null> {
  const { locale, prefix, rest } = localeOfPath(site, dir === '/' ? '/' : dir.replace(/\/$/, '') || '/');
  const dirRest = rest.endsWith('/') ? rest : `${rest}/`;
  const shared = await env.DB.batch<Record<string, unknown>>(sharedStmts(env.DB, site, locale)).then((x) => parseShared(x.map((y) => y.results)));
  const feeding = shared.collections.filter((c) => c.has_feed === 1);
  let cols: CollectionRow[] = [];
  let tag: { slug: string; display: string } | null = null;
  let label = '';
  if (dirRest === '/') {
    cols = feeding;
    label = '';
  } else {
    const c = feeding.find((x) => dirRest === x.path_prefix);
    const t = feeding.find((x) => dirRest.startsWith(`${x.path_prefix}tag/`));
    if (c) {
      cols = [c];
      label = c.label;
    } else if (t) {
      const slug = dirRest.slice(`${t.path_prefix}tag/`.length).replace(/\/$/, '');
      tag = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? await env.DB.prepare('SELECT slug, display FROM tag WHERE collection_key = ? AND locale_code = ? AND slug = ? AND deleted_at_utc IS NULL').bind(t.collection_key, locale, slug).first<{ slug: string; display: string }>() : null;
      if (!tag) return null;
      cols = [t];
      label = `${t.label}: ${tag.display}`;
    } else return null;
  }
  const rows = cols.length
    ? (
        await env.DB
          .prepare(
            `SELECT i.content_item_key, i.content_item_uuid, i.title, i.path, i.summary, i.blocks_json, i.published_at_utc, i.first_published_at_utc FROM content_item i
              WHERE i.collection_key IN (${cols.map(() => '?').join(',')}) AND i.locale_code = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL AND i.is_noindex = 0
                ${tag ? 'AND i.content_item_key IN (SELECT ct.content_item_key FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE t.collection_key = i.collection_key AND t.locale_code = i.locale_code AND t.slug = ? AND t.deleted_at_utc IS NULL)' : ''}
              ORDER BY i.first_published_at_utc DESC, i.content_item_key DESC LIMIT 30`,
          )
          .bind(...cols.map((c) => c.collection_key), locale, ...(tag ? [tag.slug] : []))
          .all<Record<string, unknown>>()
      ).results
    : [];
  const authors = rows.length
    ? (await env.DB.prepare(`SELECT ca.content_item_key AS k, a.display_name AS name FROM content_author ca JOIN author a ON a.author_key = ca.author_key WHERE a.deleted_at_utc IS NULL AND ca.content_item_key IN (${rows.map(() => '?').join(',')}) ORDER BY ca.sort_order`).bind(...rows.map((r) => r.content_item_key)).all<{ k: number; name: string }>()).results
    : [];
  const entries: FeedEntry[] = rows.map((r) => ({
    uuid: idOf(r.content_item_uuid),
    title: r.title as string,
    url: `${base}${r.path as string}`,
    summary: r.summary as string,
    blocks: cleanBlocks(JSON.parse(r.blocks_json as string)),
    date: new Date((r.first_published_at_utc ?? r.published_at_utc) as string),
    updated: new Date((r.published_at_utc ?? r.first_published_at_utc) as string),
    authors: authors.filter((a) => a.k === r.content_item_key).map((a) => a.name),
  }));
  const ctxLike = { env, site, shared };
  const name = siteNameOf(ctxLike);
  const self = `${base}${url.pathname}`;
  const body = renderFeed(format, {
    title: label ? `${name} - ${label}` : name,
    description: shared.settings.seo_description || label || name,
    link: `${base}${prefix}${dirRest}`,
    self,
    locale,
    siteName: name,
    entries,
  });
  const tags = [`site:${site.code}`, `locale:${locale}`, 'kind:entry', 'settings', ...cols.map((c) => `collection:${c.collection_code}`)];
  return data(site, body, FEED_TYPES[format], cacheHeaders(env, tags), true);
}

async function apiSearch(request: Request, url: URL, env: SiteEnv, site: SiteInfo): Promise<Outcome> {
  const asked = url.searchParams.get('locale') ?? '';
  const loc = site.locales.includes(asked) ? asked : site.default_locale;
  const guard = await searchGuard(request, env);
  if (guard) return { kind: 'response', response: withHeaders(guard, secureHeaders(site, true)), cache: false };
  const q = (url.searchParams.get('q') ?? '').trim();
  if (q.length > SEARCH_MAX_Q) return { kind: 'response', response: withHeaders(jsonError(422, 'q_too_long'), secureHeaders(site, true)), cache: false };
  const hits = await searchSite(env.DB, site.code, loc, q);
  const res = json({ ok: true, q, locale: loc, results: hits.map((h) => ({ title: h.title, path: h.path, excerpt: h.excerpt })) }, { headers: NO_STORE });
  return { kind: 'response', response: withHeaders(res, secureHeaders(site, true)), cache: false };
}

/** Rate limit of search (per hashed IP). Null = allowed. */
async function searchGuard(request: Request, env: SiteEnv): Promise<Response | null> {
  if (!env.RATE_SALT) return jsonError(503, 'temporarily unavailable');
  const r = await rateLimiter(env.SEARCH, (req) => ipKey(req, env.RATE_SALT!, 'search'))(request);
  return r.allowed ? null : rateLimitedResponse(r);
}

async function searchPageOutcome(request: Request, url: URL, env: SiteEnv, site: SiteInfo, ctx: RenderCtx): Promise<Outcome> {
  const q = (url.searchParams.get('q') ?? '').trim();
  let built: Built;
  if (!q) built = searchPage(ctx, '', [], false);
  else {
    const guard = await searchGuard(request, env);
    if (guard) return { kind: 'response', response: withHeaders(guard, secureHeaders(site, true)), cache: false };
    built = q.length > SEARCH_MAX_Q ? searchPage(ctx, q.slice(0, SEARCH_MAX_Q), [], true, 422) : searchPage(ctx, q, await searchSite(env.DB, site.code, ctx.locale, q), true);
  }
  return { kind: 'page', built, site, headers: pageHeaders(env, site, built, ctx.shared.settings.code_injection_script_origins), cache: false };
}

async function preview(env: SiteEnv, site: SiteInfo, url: URL, now: Date): Promise<Outcome> {
  const token = decodeURIComponent(url.pathname.slice('/preview/'.length)).replace(/\/$/, '');
  const row = await previewItem(env.DB, site, token, now);
  const loc = row?.locale_code ?? site.default_locale;
  const pre = loc === site.default_locale ? '' : `/${loc}`;
  const shared = await env.DB.batch<Record<string, unknown>>(sharedStmts(env.DB, site, loc)).then((x) => parseShared(x.map((y) => y.results)));
  const ctx: RenderCtx = { env, site, url, locale: loc, prefix: pre, base: baseUrl(site, url), shared, now };
  // No 404 sampling here: the path holds the secret token.
  const built = row ? await itemPage(ctx, row, draftData(row), { preview: true }) : notFoundPage(ctx);
  const headers = pageHeaders(env, site, { ...built, noindex: true, cacheable: false }, shared.settings.code_injection_script_origins, built.status);
  headers.set('X-Robots-Tag', 'noindex');
  return { kind: 'page', built: { ...built, noindex: true, cacheable: false }, site, headers, cache: false };
}

export { baseTags };

/** A site path (not protocol-relative, no backslash) or an absolute https URL. */
export function safeRedirectTarget(to: string): boolean {
  if (/[\s\\]/.test(to)) return false;
  if (to.startsWith('/')) return !to.startsWith('//');
  try {
    return new URL(to).protocol === 'https:';
  } catch {
    return false;
  }
}

const MEDIA_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/v[1-9][0-9]{0,5}\/[a-z0-9_]{1,20}\.(webp|jpg|png|gif)$/;
const MEDIA_TYPES: Record<string, string> = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif' };

/**
 * Local/demo only (MEDIA_HOST unset or *.localhost): GET /media/<uuid>/v<n>/<code>.<ext> straight from the R2 binding,
 * read-only, images only. Keys are versioned, so a hit is cacheable for a year. Production uses media.<domain>.
 */
async function serveLocalMedia(env: SiteEnv, site: SiteInfo, key: string): Promise<Outcome> {
  const ext = MEDIA_KEY_RE.exec(key)?.[1];
  const obj = ext && env.MEDIA ? await env.MEDIA.get(key) : null;
  if (!obj || !ext) return { kind: 'response', response: plain(site, 'Not found', 404, 'text/plain; charset=utf-8', NO_STORE), cache: false };
  const headers = new Headers({ 'content-type': MEDIA_TYPES[ext]!, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-length': String(obj.size) });
  return { kind: 'response', response: new Response(obj.body, { headers }), cache: false };
}
