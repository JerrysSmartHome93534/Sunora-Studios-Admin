# Changelog -- _tpl_admin

Each release is a git tag `vX.Y.Z`. Sites take a release with `git fetch template --tags && git merge vX.Y.Z`
(`docs/UPGRADING.md`). Every entry ends with **Upgrade notes** for sites.

## v1.3.0 — 2026-12-09
- **Skeleton modules** `helpdesk`, `crm`, `booking`: design docs (`standards/HELPDESK.md`, `CRM.md`, `BOOKING.md`),
  their tables, and Tickets / Organizations / Bookings sections showing "coming soon" until built. On by default.
- `standards/EMAIL.md`: mail host and inbound/outbound research with a recommendation (mail host still undecided).
- Tests: passkey and preview-link tests now use one clock (they broke once the real date passed the fixed 2026-11-26 test date).
- MCP tool names reserved for the three modules (`standards/MCP.md`); `docs/ADAPTING.md` "3a" checklist.

**Upgrade notes:** three migrations (0016_helpdesk, 0017_crm, 0018_booking) add empty tables only; no existing table
changes. Add `"helpdesk": true, "crm": true, "booking": true` to `modules` in `site.config.jsonc` (the config check
refuses a modules block without them); set any to `false` to hide it.

## 1.2.0 -- 2026-11-27
- **Live demo on Cloudflare** config: `config/tpladmin.site.config.jsonc` + `config/tpladmin.state.json` (admin
  tpladmin, sample site tplsite, media tplmedia on epsiloneridani.cc; Workers Free; no cron; no MCP).
- **Publish goes live without a cron:** due cache purges are sent right after each successful admin write; the cron (when
  there is one) is the retry.
- `budget.cron` may be `null`: no cron trigger, and the Jobs screen says scheduled jobs are off.
- The admin CSP is built from the config being deployed (`SITE_CONFIG`), not always the demo config.
- `tools/deploy-ci.sh`: one gated deploy (config-apply refusing DEMO, tests, check, build, D1 Time Travel restore point,
  migrations, both Workers, health checks, release rows), used by the manual GitHub **deploy** workflow and on JDEV.
- CI is cheaper: superseded runs cancelled, docs-only changes skipped, no fork PRs, 15-minute cap.

**Upgrade notes:** no migrations. `budget.cron` keeps working as before; set it to `null` only if the site has no cron.
Sites deploying from GitHub add the `CLOUDFLARE_API_TOKEN` secret and `CLOUDFLARE_ACCOUNT_ID` variable
(`docs/UPGRADING.md` "Deploy a site from GitHub"). Sites that changed `apps/admin/package.json` postbuild: take the
template's line.

## 1.1.0 -- 2026-11-26
- **View panel** (palette button in the admin header): each signed-in person picks their own admin look, with a live
  preview beside the controls; nothing changes until Apply. Settings: System / Light / Dark / Schedule (light and dark
  from chosen hours), six accent palettes that each set buttons, links, focus rings, chart lead colour and their own
  glow (violet default, blue, teal, sage, rust, rose), background Glow / Soft / Plain, high contrast, text size
  90-125% (per browser). Saved per person (`GET`/`PUT /api/me/preferences`, table `user_preference`). The public site
  is not affected. Every palette x mode x background x contrast choice is proven >= 4.5:1 by test.
- `tokens.css`: classes `theme-light` / `theme-dark` force a look on one element (used by the preview).

**Upgrade notes:** new migration `0015_user_preference.sql`: back up, then `wrangler d1 migrations apply --remote`
before deploying. Sites that changed `tokens.css`: keep your values and add `, .theme-light` / `, .theme-dark` to the
light `:root` and toggle-dark selectors (see the template file). No config changes.

## 1.0.0 -- 2026-11-26
First release: the standard admin.* console and public site renderer, built and verified locally (not deployed).
- Admin console: Overview and dashboards (traffic, page speed, inbox, health, releases, data health, MCP usage,
  Cloudflare budget at 70%), full editor (drafts, autosave, live preview, revisions with compare, schedule, trash,
  checks, translations, assistant-draft diff before publish), collections (feed, curated, by year, grid), board and
  calendar, menus, tags, snippets, redirects, media library, forms, inbox, contacts, Admin settings with About panel.
- Public site: live render from D1 behind the edge cache, purge by cache tag on publish, SEO, feeds, sitemap, search
  (D1 FTS5), forms with Turnstile, preview links.
- Login with Cloudflare Access (passkeys optional); MCP connector with 11 draft-only tools.
- Data rules in SQL triggers (row_version, no hard deletes, append-only logs, automatic 301s); migrations 0001-0014.
- Default brand: light and dark themes with a soft purple/blue/green glow, one token file for admin and site,
  contrast proven by test.
- Version 1.0.0 shown in the admin header, sidebar, About panel, site footer and `/health`.
- The rules (`standards/`) live in the repo, so template releases carry them.
- Tools: new-site (clones the template so releases merge), config-apply, cf-setup and deploy (dry-run until approved),
  backup-d1, dependency gate, set-version, contrast check, dev-up/down/sweep.

**Upgrade notes:** first release; nothing to upgrade from.
