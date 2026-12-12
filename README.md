> ⚠️ PRIVATE — © Jerry Reinitz, All Rights Reserved. Proprietary source; not to be taken or used in any way
> without written consent. See LICENSE, PRIVACY.md and THIRD_PARTY_NOTICES.md.

# blank_admin_module_site_template — the admin.* console template (v1.3.0)

The code of `_tpl_admin`: the standard admin console (`admin.<domain>`) and public site renderer for our Cloudflare
websites. This repository is a snapshot of the template's `01_git_repo` at tag `v1.3.0`; the template folder around
it (site.config.jsonc, CLAUDE.md, testing and brand folders) and the full history stay on JDEV. Releases:
`CHANGELOG.md`. New site: `docs/ADAPTING.md`. Taking releases: `docs/UPGRADING.md`. Rules: `standards/`.

## Layout

npm workspaces monorepo, Node 24, modelled on `website_armando_rivera/`. Every site-specific value is read from
`../site.config.jsonc` through `tools/config-apply.mjs`.

```
.github/workflows/        ci.yml, deploy.yml: files only, nothing runs them until a GitHub repo exists
apps/
  admin/                  SvelteKit SPA (adapter-static), served as admin Worker assets
    messages/             en.json, es.json (Paraglide JS; compiled into src/lib/paraglide/)
    src/lib/sections.ts   section registry (sidebar, routes, help, shortcuts) + one Entries section per collection
    src/lib/components/   shell/ (Kpi Panel PageHead Sidebar HelpDrawer ...) and ui/ (shadcn-svelte style parts)
    src/lib/charts/       Chart.svelte (ECharts, lazy) + Line Bars Donut Heatmap Spark; format.ts (tested helpers)
    src/lib/editor/       Tiptap editor, blocks, entries lists; src/lib/audience/ media, forms, contacts
    src/routes/           overview analytics visitors messages contacts forms media pages entries board calendar
                          menus snippets tags redirects sites releases data-health jobs mcp-usage budget audit email settings
  site/                   SvelteKit (adapter-cloudflare): every site and locale rendered live from D1 behind the edge
                          cache; logic in src/lib/server/ (docs/SITE_WORKER.md)
workers/admin/            the admin Worker entry: handle() from admin-core, static assets, scheduled()
packages/
  admin-core/             the admin API: auth/ (Access JWT, passkey option, origin, preview, rate limits), mcp/,
                          modules/{ops,content,audience}/, data.ts (row_version update helper), jobs.ts (one cron)
  core/                   kinds blocks collections config (zod schema) csp sanitize seo media-variants csv http ids time
  theme/                  site theme components (also used by the admin preview)
config/demo.site.config.jsonc   the demo config the committed wrangler files and seed are generated from
database/
  migrations/             0001_core ... 0014_collection_retire (docs/SCHEMA.md is generated from them)
  seed/                   0000_site_catalog.sql (generated) and demo/ (demo content, inbox, insights)
  test-d1.ts test-r2.ts   node:sqlite + in-memory R2 stand-ins for tests
docs/                     SCHEMA.md (generated: node tools/schema-doc.mjs), SITE_WORKER.md
tools/
  config-apply.mjs        wrangler.jsonc vars/bindings + site_catalog/collection seed from the config
  new-site.mjs            copy this template to a new site folder + its own git repo
  cf-setup.sh             every Cloudflare resource for one project (idempotent; --dry-run | --apply)
  deploy.sh               --dry-run | --preview | --live | --rollback; gates, backup first, launch approval
  dev-up.sh dev-down.sh dev-sweep.sh   the only way to run local servers (systemd scope, hard lifetime)
  dev-access.mjs          local Access stand-in: key set + test JWTs (demo mode only)
  passkey-invite.mjs      first passkey invite (auth.mode = passkey)
  record-release.mjs      POST /api/releases (version, sha, notes) with the service token
  backup-d1.sh            table-by-table D1 backup into ../09_backups/db/ (not `wrangler d1 export`: FTS5 tables)
  rebuild-search.mjs      rebuilds search_index from published content after a restore
  schema-doc.mjs i18n-add.mjs third-party-notices.mjs security/csp.mjs
```

Source map: `standards/*.md` name the Armando / Neighborhood Blocks file each piece comes from.

## Live demo
The template runs on Cloudflare as a real site: admin https://tpladmin.epsiloneridani.cc (Cloudflare Access login),
sample site https://tplsite.epsiloneridani.cc, media on tplmedia. Config `config/tpladmin.site.config.jsonc`, ids
`config/tpladmin.state.json`. Deploy: GitHub → Actions → **deploy** → Run workflow (runs `tools/deploy-ci.sh`:
tests, build, D1 restore point, migrations, both Workers, health checks, release rows). CI runs on pushes and PRs.

## Start a new site
Every site gets its own folder, its own git repo and its own Cloudflare resources (one D1 per project).
1. `node tools/new-site.mjs <name> <dest>` (from this repo): copies the template folder, fills the name, and clones this repo
   into `<dest>/01_git_repo` at the release tag with a `template` remote (later releases merge: `docs/UPGRADING.md`).
   Then adapt it to the site: `docs/ADAPTING.md`.
2. In `<dest>`: fill every `REPLACE_ME` in `site.config.jsonc`.
3. `cd <dest>/01_git_repo && npm install --before=<today minus 14 days> --prefer-offline`, then
   `node tools/config-apply.mjs --config ../site.config.jsonc`.
4. Local dev: `tools/dev-up.sh <owner> <service> -- <command>`; `npm test && npm run check && npm run build`.
5. `tools/cf-setup.sh --dry-run --config ../site.config.jsonc`: read the plan. Nothing is called.
6. Jerry approves. `CF_SETUP_APPROVED=<today> tools/cf-setup.sh --apply --config ../site.config.jsonc` creates D1, R2, Access apps,
   service token, Web Analytics; writes `13_secrets/cf_state.json` (ids only). Then
   `node tools/config-apply.mjs --config ../site.config.jsonc --state ../13_secrets/cf_state.json` and commit the wrangler files.
   The Zone Cache Purge token is minted by hand (the plan says how).
7. Secrets: values into `13_secrets/` (mode 600), then `wrangler secret bulk` per Worker (names listed by the plan).
8. Migrations: `tools/backup-d1.sh --config ../site.config.jsonc`, then
   `npx wrangler d1 migrations apply DB -c workers/admin/wrangler.jsonc --remote`.
9. `tools/deploy.sh --dry-run --config ../site.config.jsonc`, then `--preview` (preview hosts only).
10. Launch, on Jerry's word: `TPL_LAUNCH_APPROVED=<today> tools/deploy.sh --live --config ../site.config.jsonc`.
    Public hosts held by another Worker are detached with a rollback file; `--rollback` puts them back.

Restore: load the NDJSON tables over a fresh schema, then `node tools/rebuild-search.mjs --local <state>` (search is derived).

## Working in this repo
Node 24 (`.nvmrc`), npm workspaces, exact dependency pins (`.npmrc` `save-exact=true`).
Install with a date fence so transitive packages obey the two-week rule:
`npm install --before=<today minus 14 days>`.

| Command | Does |
|---|---|
| `npm install` | also runs `prepare`: `svelte-kit sync` for both apps (generates `.svelte-kit/tsconfig.json` that vitest needs) |
| `npm test` | vitest (68 files): config schema, config-apply, core, admin-core, admin app helpers, site server, worker |
| `npm run check` | `tsc --noEmit` per package and Worker, `svelte-check --fail-on-warnings` for both apps and the theme, `tsc -p database`, `schema-doc --check` (docs/SCHEMA.md current) |
| `npm run build` | builds `apps/admin` (static, `build/`) and `apps/site` (`.svelte-kit/cloudflare`) |
| `npm run dev` | `wrangler dev --local` for the admin Worker; run `npm run build -w @tpl/admin-app` first so assets exist |
| `npm run config:apply` / `config:demo` | `node tools/config-apply.mjs --config <file> [--demo]` rewrites both `wrangler.jsonc` files and `database/seed/0000_site_catalog.sql` (needs Node 24, no build step) |
| `npm run notices` | regenerates `../THIRD_PARTY_NOTICES.md` from `package-lock.json` |

The committed wrangler files and seed are generated from `config/demo.site.config.jsonc`; a real project reruns
`config-apply` with its own `site.config.jsonc` (REPLACE_ME values are refused unless `--demo`). `database_id`,
`ACCESS_AUD` and `ACCESS_AUD_MCP` stay placeholders until the D1 database and Access apps exist.

Site Worker locally: `npm run build -w @tpl/site`, then
`npx wrangler dev --local -c apps/site/wrangler.jsonc --port 8788 --persist-to .wrangler/<state>` (the same `--persist-to`
as the admin Worker, so publishing in the admin shows on the site; start the admin first). Secrets for local runs go in
`apps/site/.dev.vars` (`RATE_SALT=...`). What it serves, cache tags and the Cache API notes: `docs/SITE_WORKER.md`.
`.github/workflows/`: `ci.yml` runs the tests on every push and pull request; `deploy.yml` runs only when started by hand ("Run workflow"). Normal deploys use `tools/deploy.sh`.

End-to-end (local, browser through browser-gate): `OWNER=<o> ACCESS_PORT=<p> ADMIN_PORT=<p> SITE_PORT=<p>
../07_testing/e2e/setup_n.sh` (fresh state + servers), then `OWNER=<o> ADMIN_PORT=<p> SITE_PORT=<p> ../07_testing/e2e/run_all.sh`;
stop with `tools/dev-down.sh <o>`.

## Local dev servers (rule)
Start every local server (wrangler dev, dev-access, vite, preview) ONLY through `tools/dev-up.sh`:
`tools/dev-up.sh <owner> <service> [--ttl SECONDS] -- <command...>` runs it in a systemd user scope with a hard
lifetime (default 45 min), so it is killed on time even if whoever started it dies. Stop with
`tools/dev-down.sh <owner>`; see what's running with `systemctl --user list-units 'tpl-*'`.
`tools/dev-sweep.sh [--dry-run]` stops any of this repo's dev processes started the old way and older than 45 min.
Never start a server with `&` or `nohup` directly.
