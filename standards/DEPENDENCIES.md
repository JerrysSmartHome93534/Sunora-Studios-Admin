# DEPENDENCIES -- what we use, and how a new one gets in

Dependencies are welcome where a well-kept open-source component saves real work. Each one must pass the gate below
before it enters the template or a site. Use each library's defaults; customize only when needed.

## Gate (every new or updated dependency)
Run it: `npm run deps:gate` (= `node tools/dep-gate.mjs --suggest`; `--offline` skips the registry checks).
`tools/test/dep-gate.test.ts` re-runs the offline part with every `npm test`.
1. Licence permissive (MIT, Apache-2.0, BSD, ISC, 0BSD and similar), or a recorded exception below. Every locked
   package is checked, not only direct ones. Record it in `THIRD_PARTY_NOTICES.md` (`npm run notices`).
2. Runs where it is used: admin app = browser (any size within reason); Workers = no Node-only APIs, small bundle,
   fits 10 ms CPU. (Judgement; not scripted.)
3. Maintained: a release in the last 12 months (`@types/*` exempt: they follow their library).
4. Pinned exactly in `package.json`, matching `package-lock.json`, and the pinned version **at least 14 days old**.
5. Svelte 5 compatible for UI pieces (the package's Svelte peer range must allow 5).

### Recorded licence exceptions (also in `tools/dep-gate.mjs` `EXCEPTIONS`)
| Package | Licence | Why it is acceptable |
|---|---|---|
| `axe-core` | MPL-2.0 | Used unmodified; runs in the admin preview iframe only; never shipped to sites |
| `lightningcss` (+ platform builds) | MPL-2.0 | Tailwind's build tool; nothing of it is deployed |
| `@img/sharp-*` | LGPL-3.0 | Optional image binaries of wrangler's local runtime; dev only, nothing deployed |

## Updating
- Monthly, or before starting a site: `npm run deps:gate`. "→ update to X" lines are safe same-major updates that pass
  the age rule; "new major X passes" lines are upgrades to plan on purpose (read the changelog first).
- Set the exact version in `package.json`, `npm install`, then `npm test && npm run check && npm run build`, then the
  browser suites (`07_testing/e2e/run_all.sh`). One commit per update group.
- A version newer than 14 days is not taken, even if `npm outdated` lists it.
- Template updates reach sites through the template merge (`docs/UPGRADING.md`), not by hand per site.

## Installed (v1.0.0)
| Need | Package | Where | Notes |
|---|---|---|---|
| App framework | `@sveltejs/kit` + `adapter-static` (admin) / `adapter-cloudflare` (site), `svelte` 5 | build | |
| Styling | `tailwindcss` 4 + `@tailwindcss/vite` | admin build | Brand tokens in `packages/theme/src/tokens.css`, mapped with `@theme`; static CSS, no Workers cost |
| UI components | `bits-ui` (shadcn-style kit written in `apps/admin/src/lib/components/ui`) | admin | We own and theme the kit |
| Data tables | `@tanstack/table-core` | admin | Core only, wrapped by our `Table` components (no Svelte adapter package) |
| Icons | `@lucide/svelte` | admin | |
| Charts | `echarts` | admin | Apache-2.0; only the chart types used; lazy-loaded, not in the first load |
| Rich text | `@tiptap/core`, `starter-kit`, `extensions`, `extension-link`, `extension-image`, `pm` | admin | Output still goes through `sanitize.ts` |
| Drag and drop | `svelte-dnd-action` | admin | Board, page tree, curated lists; keyboard drag |
| Dates in pickers | `@internationalized/date` | admin | bits-ui's calendar types |
| Interface text | `@inlang/paraglide-js` | admin, site | en + es; content translations live in D1 |
| Revision compare | `diff` (jsdiff) | admin, admin-core | |
| Export to Markdown | `turndown` (+ `@types/turndown`) | admin | |
| Pre-publish accessibility | `axe-core` | admin preview only | Lazy-loaded; never on sites |
| Validation | `zod` | everywhere | API input, form specs, MCP tool inputs |
| MCP server | `@modelcontextprotocol/server` | admin-core | Stateless `POST /mcp` |
| Passkeys | `@simplewebauthn/server` + `/browser` | admin-core, admin | Used only when `auth.mode = passkey` |
| Feeds | `feed` | site | RSS, Atom, JSON Feed |
| Structured data | `schema-dts` | site | Types only, no runtime |
| Visitor search | D1 FTS5 | site | Built in, no package |
| Build and test | `wrangler`, `@cloudflare/workers-types`, `vite`, `vitest`, `svelte-check`, `typescript`, `tsx`, `@types/node` | dev | |

## Planned, not installed (add when the feature is built; still passes the gate then)
| Need | Package | When |
|---|---|---|
| Broken-link checker | `linkinator` | Later: runs from JNODE cron against live sites, never in a Worker |
| Newsletter | provider SDK, if any | After `email.provider` is chosen |

## Deliberately not installed (do not add by default)
| Package | Why not |
|---|---|
| `web-vitals` | The optional page-speed beacon is off by default (`visits.beacon_sample_rate: 0`); Cloudflare Web Analytics already gives LCP/INP/CLS. Install only when a site turns the beacon on (Armando uses 6.2.3) |
| Better Auth | Only for in-app login with roles (`auth.roles: true`, Neighborhood Blocks pattern); the default is Cloudflare Access |
| Leaflet | Maps; only for a site that needs one (Neighborhood Blocks) |
| Pagefind | Replaced by D1 FTS5 search (no static build step) |
| A date library | `Intl` (built in) covers formatting |
