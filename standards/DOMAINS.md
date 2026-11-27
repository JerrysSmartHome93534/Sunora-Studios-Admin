# DOMAINS -- hosts, sites and multi-site

All hostnames live in `site.config.jsonc` (`domains`, `sites`). Nothing else may hard-code a host.

## Workers per project
| Worker | Serves | Public? |
|---|---|---|
| `<id>-admin` | admin app (static assets, SPA fallback) + `/api/*` + `/mcp` + `/public/health` | yes, behind Access |
| `<id>-site` | every public site, chosen by `Host`; pages rendered live from D1 behind the edge cache (`Cache-Tag` per site, locale, item, snippet, menu); forms, search, preview links, 404 sampling, `/health` | when launched |
| R2 custom domain | `media.<domain>`: images and files straight from R2, edge-cached | yes |

The admin app is static assets (free); its Worker runs only for `/api/*`, `/mcp` and `/public/health`.
Cached site responses are still billed as Worker requests on Paid (`LIMITS.md`), so renders stay cheap.
| `<id>-admin-dev`, `<id>-site-dev` | optional `domains.dev_admin`; own D1 | behind Access |
Custom-domain routes only. `workers_dev: false`, `preview_urls: false`.

## Single site vs multi-site
The model is always multi-site; a single site is a list of one.
- `sites[]` -> `site_catalog` rows (code, host_primary, theme, is_launched) -> Host routing in the site Worker ->
  analytics targets -> health probes -> admin site switcher.
- **Single site** (e.g. AnaShah.com): one entry; the admin hides the site switcher and "All sites" totals.
- **Multi-site** (e.g. Armando main + talent; likely JerryReinitz.com and ReinitzIndustries.com): one entry each;
  content, menus, redirects, analytics and media usage are per site; media library is shared.
- `site_code` is a CHECK-free text column validated against `site_catalog`, so adding a site is a config change plus a
  seed row, not a table rebuild (Armando's CHECK on `site_code` needed a migration per site).
- Preview hosts render a site but tag all writes as test data.
- `is_launched=false` = noindex, robots disallow, and the launch gate in the deploy script.

## The template's live demo
`config/tpladmin.site.config.jsonc` (+ `config/tpladmin.state.json`): admin `tpladmin.epsiloneridani.cc`, one sample
site `tplsite.epsiloneridani.cc`, media `tplmedia.epsiloneridani.cc`. Extra hosts stay one level under the zone so the
free Universal certificate covers them (`x.tpladmin.epsiloneridani.cc` would not be covered). Workers Free, no cron.

## Health
Every Worker answers `GET /health` with `{ok: true, version}`. Version comes from `git describe` at build.

## Rules (learned the hard way)
- Register every domain, alias and redirect in `domains` on day one. Neighborhood Blocks' old `.org` hosts were never
  redirected and Google indexed them.
- Prove each host resolves before calling a deploy done. Check from JDEV via 1.1.1.1 DNS-over-HTTPS and `curl --resolve`.
- Going live detaches domains only from the Worker that held them, with an explicit rollback
  (Armando `2611251300_ArmandoSiteDeploy.sh --preview|--live|--rollback`, live needs a dated approval variable).
- Tokens: `cloudflare_api_token.txt` deploys Workers and attaches domains but cannot read DNS. Never pass a token on the
  command line; use `curl -K -`. See `~/.claude/loadout/domains-tls.md`.
