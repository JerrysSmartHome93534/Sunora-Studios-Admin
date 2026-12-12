# ADAPTING -- fitting the template to one site

For the person or AI turning a fresh copy (`tools/new-site.mjs`) into a real site's console. Every part of the
template can be changed for a site, at any time. This guide says where each kind of change lives, so a change lands
in one place and later template releases still merge cleanly (`docs/UPGRADING.md`).

## 1. Facts first: `site.config.jsonc` (one folder up)
Everything that names this site lives here and nowhere else: project id and name, Cloudflare account, domains
(`admin`, `media`, per-site hosts), `sites[]` with their locales, `collections[]`, `modules` on/off, auth mode, MCP
limits, publish cache time, budget, board stages. After any change:
`node tools/config-apply.mjs --config ../site.config.jsonc` (writes both `wrangler.jsonc` files and the site seed).
The schema with every allowed key is `packages/core/src/config.ts`; `config/demo.site.config.jsonc` is a filled example.

## 2. Where each change goes
| You want to change | Edit | Notes |
|---|---|---|
| Colours, fonts, glow, light/dark | `packages/theme/src/tokens.css` | One file themes admin and site. Keep the variable names. `npm run check:contrast` must pass |
| View panel palettes (each person's admin look) | `packages/core/src/appearance.ts` (`PALETTES`) | First palette = the default and must match `tokens.css`; `tools/test/appearance.test.ts` proves contrast |
| Public page layout, header, footer | `packages/theme/src/PageLayout.svelte`, `site.css` | Classes are `t-*` |
| How a block renders | `packages/theme/src/blocks/*.svelte`, `Blocks.svelte` | |
| Add a block type | `packages/core/src/blocks.ts` (`BLOCK_TYPES` + zod schema), a renderer in `packages/theme/src/blocks/`, its editor form in `apps/admin/src/lib/editor/` | Sanitize rules: `packages/core/src/sanitize.ts` |
| Page kinds and their fields | `packages/core/src/kinds.ts` (`KINDS`, `ENTRY_FIELD_MENU`) | Kinds are `home`, `page`, `landing`, `entry` by design; blog-like content is a collection |
| Blog, portfolio, events... | `collections[]` in `site.config.jsonc` | Prefix, list style, dates, feed, extra fields from `COLLECTION_FIELDS` (`packages/core/src/collections.ts`) |
| Admin menu and screens | `apps/admin/src/lib/sections.ts`, `apps/admin/src/routes/` | A module switched off in config hides its menu, routes and MCP tools |
| Overview KPIs and charts | `apps/admin/src/routes/+page.svelte`, `apps/admin/src/lib/charts/` | Rules for numbers: `standards/KPIS.md` |
| Interface text (en, es, more) | `node tools/i18n-add.mjs <file.json>` | Never hand-edit `apps/admin/messages/*.json` while others work; the tool locks and compiles |
| API behaviour | `packages/admin-core/src/modules/` | Each module is one file chain; tests beside them |
| Claude connector tools | `packages/admin-core/src/mcp/tools.ts`, `guard.ts` | `standards/MCP.md` |
| Tables and data rules | a new migration in `database/migrations/` (see §3) | `standards/DATA_RULES.md`; `npm run schema:doc` |
| Demo content | `database/seed/demo/` | Keep it showing every feature; the demo is how a site is tested |
| Security headers, CSP | `packages/core/src/csp.ts`; script origins in site settings | |
| Libraries | `package.json` + `npm run deps:gate` | `standards/DEPENDENCIES.md` |

## 3. Habits that keep upgrades easy
- **Site migrations start at `1000_`** (`database/migrations/1000_<name>.sql`, `1001_...`). The template uses
  `0001`–`0999`, so a template release never collides with a site migration. Never edit a migration that has run.
- **Commit site changes in small, named commits** (`site: ...`). A merge conflict is then easy to read.
- **Prefer config over code.** If a change could be a config key that other sites would want too, make it one in the
  template instead and take it through a template release.
- **Fix template bugs in the template**, not only in the site: fix it in `_tpl_admin`, release, merge. A fix made only
  in one site stays there.
- **Version:** bump the site with `npm run version:set -- <x.y.z> --config ../site.config.jsonc` before each deploy
  worth naming. The admin header, sidebar, About panel, site footer and `/health` show it.

## 3a. Help desk, CRM, booking (skeleton modules)
These ship on with "coming soon" screens and their tables (migrations 0016-0018). To make one real on a site:
1. Read its design: `standards/HELPDESK.md`, `standards/CRM.md`, `standards/BOOKING.md`. Build it in the template,
   not the site, so every site gets it.
2. Help desk needs mail first (`standards/EMAIL.md`): pick the mail host, create the site's mailboxes, set DNS
   (MX, SPF, DKIM, DMARC), choose the inbound path, and set `email.provider` / `email.from` so replies send.
3. Store mail host and provider credentials with `wrangler secret put`; local copies in `13_secrets/` (mode 600).
4. Not using a module on this site: set its flag to `false` in `modules`; its screen and MCP tools disappear (the
   empty tables stay; tables are never dropped).

## 4. Done: the site is ready for its Cloudflare setup when
1. `grep -rn REPLACE_ME ../site.config.jsonc` prints nothing.
2. `npm test && npm run check && npm run build` pass (includes contrast, versions, dependency licences).
3. `npm run deps:gate` passes.
4. Local run (`tools/dev-up.sh`): every admin screen opens with no console errors; the site home page, a collection
   list and an entry render in light and dark; `../07_testing/e2e/run_all.sh` passes against the site's demo seed.
5. `tools/cf-setup.sh --dry-run --config ../site.config.jsonc` lists the resources you expect.
6. Brand checked by eye: the glow (or the site's own background) does not fight the text; logo and favicon in place.
Then Jerry's go for `cf-setup --apply` and the deploy (`README.md` "Start a new site").
