# Site Worker (`apps/site`)

One Worker serves every public site, chosen by `Host` (`site_catalog.host_primary`, `hosts_preview`; a preview host
renders the site but tags every write `is_test` and always sends `noindex`). All request logic is in
`apps/site/src/lib/server/` and runs without SvelteKit in tests (`router.test.ts`, `forms.test.ts`); `hooks.server.ts`
only connects it to SvelteKit and the edge cache. Pages are server-rendered with `packages/theme` and send **no
JavaScript** (`csr = false`), so the CSP needs no inline-script hashes.

| Path | Answer |
|---|---|
| `/health` | `{ok:true, version}` for any host |
| `/robots.txt`, `/sitemap.xml` | per site; unlaunched or preview host = `Disallow: /` and `noindex` on every response |
| `/sitemap-index.xml`, `/sitemap-<n>.xml` | past 5,000 URLs `/sitemap.xml` becomes a sitemap index of `/sitemap-<n>.xml` files (5,000 each, 50,000 in all); the index URL always works |
| `/media/<uuid>/v<n>/<code>.<ext>` | **local/demo only** (`MEDIA_HOST` unset or `*.localhost`): the image straight from the `MEDIA` R2 binding, read-only, `public, max-age=31536000, immutable`; production media URLs are `https://media.<domain>/...` and this path is a normal 404 |
| `<prefix>feed.xml`, `atom.xml`, `feed.json` | collections with `feed: true`, per tag (`<prefix>tag/<slug>/`), site-wide (`/feed.xml`), per locale |
| `/search?q=`, `/api/search?q=&locale=` | FTS5 `search_index`, one site + locale, `SEARCH` rate limit per hashed IP, `q` <= 100 chars |
| `POST /api/forms/<form_uuid>` | `FORMS` rate limit, Turnstile (fail closed), `validateSubmission`, `messages` row, outbox mail; JSON or no-JS post (303 back with `?sent=1`) |
| `/preview/<token>` | the item's draft (token hash, expiry, revocation checked); `noindex`, `private, no-store` |
| everything else | published item at that path, collection index (`?page=N`), tag archive, then `site_redirect` (301; a stored target the browser would read as another host, `//x` or `/\x`, is never sent), then the themed 404 |

A collection removed from `site.config.jsonc` is **retired** by `config-apply` (`deleted_at_utc` set, never deleted):
its entries stay, are still served at their paths and still editable; its index page (and tag archives) answer 404, and
trigger `collection_retire_purge` (migration 0014) queues `collection:<code>` + `site:<code>`. Putting the code back in
the config brings it back.

Misses on the 404 write one sampled Analytics Engine point (`index1 'notfound'`, blobs path / site / referrer host /
is_test; at most 60 per isolate per 10 s) and never touch D1. Preview paths are never logged.

## Cache tags (what a page carries, what the admin purges)
| Response | `Cache-Tag` |
|---|---|
| item page | `site:<code>`, `locale:<l>`, `menu:header`, `menu:footer`, `settings`, `item:<uuid>`, `kind:<kind>`, `collection:<code>` (entries and every `collection_list` block), `snippet:<uuid>` (named and, for a translation, rendered), `form:<uuid>`, `media:<uuid>` |
| collection index / tag archive | base tags, `kind:entry`, `collection:<code>`, `media:<uuid>` of the covers |
| feeds | `site`, `locale`, `kind:entry`, `settings`, `collection:<code>` |
| sitemap | `site:<code>`, `kind:home/page/landing/entry`, `collection:<code>` of the site (any publish clears one of them, so `lastmod` never lags) |
| redirect | `site:<code>`, `locale:<l>` |
| search, preview, 404, forms, API | none: `private, no-store` |

Admin side (`purge_job.cache_tags_json`): publish/unpublish/trash/move = `item`, `kind`, `collection`, menus that link it,
sibling translations' `item:` (+ `site`/`locale` when the path changes); snippet edit = `snippet:<uuid>`; menu edit =
`menu:<code>`; settings = `settings` + `site`; redirects, tags, authors = `site` (+ `locale`, `collection`); form edit =
`form:<uuid>`; media edit or replace = `media:<uuid>`; a collection `path_prefix` change (config-apply writes D1 directly)
= `collection:<code>` + `site:<code>` via trigger `collection_prefix_change` (migration 0013).
`menu:<code>`, `settings` and `media:<uuid>` are not site-scoped: a purge may clear more than one site, never less.

Cache-Control: `public, max-age=60, s-maxage=<publish.cache_ttl_seconds>` (browser 60 s, edge as long as the config says;
sitemap/robots/redirects: at most 1 h).

## Cache API and tag purge (Cloudflare docs, Workers > Runtime APIs > Cache)
- The Worker stores pages with `caches.default.put(key, response)`; the response keeps its `Cache-Tag` header, and a
  zone purge by tag removes those entries. `cache.match()` does not return `Cache-Tag`: never re-`put` a matched
  response (the copy would be untagged and a tag purge would miss it). The hook never does.
- `cache.put` is not compatible with tiered caching, and `cache.delete` clears only the data center the Worker ran in;
  contents do not replicate across data centers. Purge by tag/URL through the zone API is the global path.
- The Cache API works only on custom domains (not `workers.dev`), which is where this Worker runs (`workers_dev: false`).
- Only plain page GETs with at most `?page=N` are cached; the cache key is `origin + path + query`, so each host has its own entries.
- Local `wrangler dev` keeps cache entries in `.wrangler/<state>/v3/cache` across restarts, and the purge API is mocked in
  DEMO (jobs are marked done without a call): delete that folder after changing the build. A new deploy of the Worker does
  not clear cached HTML either: purge `site:<code>` for every site after a theme or renderer change.
- Cached responses carry the `Cache-Tag` header at the edge only; Cloudflare strips it before the visitor sees it.

## Environment
Bindings `DB`, `MEDIA`, `VISITS`, `FORMS` (5/min), `SEARCH` (30/min); vars `VERSION`, `PROJECT_NAME`, `MEDIA_HOST`,
`CACHE_TTL_SECONDS`, `NOTFOUND_SAMPLE_RATE` (written by `config-apply` from `visits.notfound_sample_rate`, default 0.1);
`TURNSTILE_SITEKEY` (public var, by hand); secrets `TURNSTILE_SECRET`, `RATE_SALT` (`wrangler secret put`; local:
`apps/site/.dev.vars`). Without `RATE_SALT` forms and search answer 503; without the Turnstile secret a form that uses
Turnstile answers 403; without a site key the widget is not drawn.

## Local caveats (`wrangler dev`, DEMO)
- **The local edge cache never purges.** Purge jobs are marked done without a zone call, and cached pages stay for
  `cache_ttl_seconds`. After a publish, reload with a cache-busting query (`?v=<n>`, not cached) or delete
  `.wrangler/<state>/v3/cache`. Tests always cache-bust.
- **Start the admin before the site.** Both share one local D1 file; starting the site first while the admin applies
  migrations can fail with `SQLITE_BUSY`. Call `tools/dev-up.sh <owner> admin ...` first, wait for its ready line, then the site.
- `wrangler dev` pins requests to one host (`main.localhost`); other site hosts are covered by unit tests.
- Images: with `MEDIA_HOST` = `media.localhost` (the demo config) pages link `/media/...` on the site itself, served
  from the local R2 state, so local pages show real pictures.
