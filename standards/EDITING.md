# EDITING -- the content editing suite

Goal: a full editing suite in every admin console, on par with what Ghost and Wagtail give site owners, on
Cloudflare. Base: Armando's editor (`apps/admin/src/lib/editor.svelte.ts`, `FieldsForm`, `PreviewFrame`).
Content model and lifecycle: `CONTENT_MODEL.md`. Libraries: `DEPENDENCIES.md`.

## How a change reaches visitors (decided: all on Cloudflare)
1. Editor saves a draft (D1, `row_version` checked).
2. **Publish** (human only) makes it live in one D1 batch and enqueues a cache purge by tag.
3. The site Worker renders pages from D1 behind the edge cache; the purge clears exactly the affected pages.
   Live within seconds. The admin shows "Live", or "Live, cache clearing" while a purge retries.
4. Images and files come from R2 on `media.<domain>`, never through a Worker. (Local demo only: with `MEDIA_HOST`
   unset or `*.localhost` the site Worker serves `/media/...` from the R2 binding, so local pages show pictures.)

## v1 features
**Editing essentials**
| Feature | Notes |
|---|---|
| Content kinds | One spec per kind: fields with help text, allowed blocks, parents, path prefix, menu rules |
| Page tree | Per site and locale; drag to reorder and re-parent (`svelte-dnd-action`); copy; bulk actions |
| Editor | Fields form from the kind spec; block list; Tiptap rich text with undo/redo; sanitized on save and on render |
| Drafts + live preview | `draft_json`; real theme components in a sandboxed `srcdoc` iframe (Armando `PreviewFrame`) |
| Autosave | At most every 10 s while typing; 409 shows "Someone else changed this" with reload/compare |
| Revisions | Every save logged; compare any two (jsdiff); revert = a new draft from the old version |
| Shareable preview link | Hashed, revocable token; 72 h expiry; site Worker renders that one draft with `noindex` |
| Schedule | Publish-at and unpublish-at; a calendar (month and week) with drag to reschedule |
| Trash | Soft-deleted items with restore |
| Reusable snippets | Shared blocks placed by reference; editing one purges every page using it |
| Content board | Kanban: Idea, Drafting, Ready for review, Scheduled, Posting, Posted (+ Cancelled); card quick view; a card links to its draft. "Ready for review" replaces approval workflows |
| Assistant drafts | Drafts touched by Claude show an "assistant" badge; Publish requires viewing the diff first |
| Help | Field help from kind specs; help drawer per screen; keyboard shortcut list |
| View panel | Each person's own admin look: System/Light/Dark/Schedule, six glow-matched accent palettes, background Glow/Soft/Plain, high contrast, text size; live preview, Apply/Reset/Defaults; saved per person. Never changes the public site |

**Structure + SEO**
| Feature | Notes |
|---|---|
| Tags, authors, featured | Tag and author archive pages; related entries by shared tags |
| Menu editor | Header, footer and extra menus per site and locale |
| Site settings | Per site: name, default SEO, default share image, social links, code-injection allow-list |
| SEO pack | Canonical, Open Graph + Twitter preview, JSON-LD (`schema-dts` types), sitemap and robots per site |
| Redirects | Automatic 301 on path change; manual redirects screen |
| 404 log | Site Worker samples misses into Analytics Engine (`visits.notfound_sample_rate`, default 0.1; capped); admin suggests redirects |
| Feeds | RSS, Atom, JSON Feed per site, tag and locale (`feed`) |

**Forms, media, checks**
| Feature | Notes |
|---|---|
| Forms builder | Form defined as data (fields, zod validation, Turnstile verified on the server); submissions in the inbox |
| Media library | Browser makes 640/1280/2400 webp + 1200x630 share jpeg; crop (1:1, 16:9, 4:3, free) and rotate on canvas; alt text required in the site's default language (other languages optional); focal point |
| Where used | Each image and file lists the pages using it; warns before trashing |
| Replace file | New upload gets a **new versioned key**; pages switch to it; the old key stays until nothing uses it |
| Documents | PDFs and other files in the same library on `media.<domain>` |
| Pre-publish checks | Missing alt text, title and description length, empty links, `axe-core` run in the preview |
| Export | Everything to JSON, plus Markdown per item (`turndown`); also an import format |

**Search + translations**
| Feature | Notes |
|---|---|
| Locales | Per site in config; one row per locale per translation group |
| Translation status | missing / draft / published / outdated per locale |
| Language switcher | Theme component; `hreflang` in head and sitemap |
| Interface text | Paraglide JS for admin and site chrome |
| Visitor search | D1 FTS5 `search_index`, per site and locale, rate-limited endpoint |

## Later
Newsletter (needs the email provider), broken-link checker (`linkinator` from JNODE cron).
## Not in the template
Members and paid tiers, comments, approval workflows.

## Rules
- Publish, unpublish and delete are human-only. Claude can create and update drafts through MCP, nothing more.
- Images never pass through a Worker for resizing; the Worker only validates and stores.

## Separate task
Wagtail sites (JerryReinitz.com, ReinitzIndustries.com) move into this editor through a one-time import, generalized
from Armando's `tools/import-wagtail/`, after the template code exists.
