# CONTENT_MODEL -- how content is shaped, stored and published

The content-management strategy for every site built from this template. Storage rules are in `DATA_RULES.md`;
screens are in `EDITING.md`.

## 1. Sites and locales
- A project has one or more **sites** (`site_catalog`, from `site.config.jsonc` `sites[]`).
- Each site has one or more **locales** (`site_locale`); the first is the default. A single-language site has one.
- Every content item belongs to exactly one site and one locale.
- URL shape: default locale has no prefix (`/about/`); other locales are prefixed (`/es/about/`).

## 2. Kinds and collections (decided 2026-11-26)
There are only four **kinds**: `home`, `page` and `landing` (the page tree) and `entry` (everything that piles
up). Blog posts, portfolio pieces, projects, publications, presentations and events are all `entry` items, split
into per-site **collections** defined in `site.config.jsonc` (`collections[]`) and mirrored into a `collection`
table by `config-apply`. One editor, one revision/schedule/SEO/feed/MCP path for every collection.
A collection removed from the config is **retired** (`deleted_at_utc` set, never deleted): its entries stay and are
still served at their paths, its index page answers 404, and a cache purge is queued (migration 0014). Putting it back
in the config revives it. The admin Content menu lists only the selected site's collections (all on "All sites").

Each collection states:
| Field | Meaning |
|---|---|
| `code`, `label` | e.g. `blog` / "Blog"; shown by name in the admin menu |
| `site` | which site it belongs to |
| `path_prefix` | e.g. `/blog/`, `/publications/` (entry path = prefix + slug) |
| `list_style` | `feed` (newest first, dated, paged), `curated` (manual drag order, no paging), `by_year` (headed by year, newest first), `grid` (image-led cards) |
| `show_dates`, `feed` | whether entries show dates; whether RSS/Atom/JSON feeds exist |
| `page_size` | for `feed` and `grid` |
| `fields` | extra fields picked from a fixed menu: `venue`, `year`, `event_name`, `event_date`, `event_end`, `location`, `external_url`, `slides_url`, `doi`, `client`, `role`, `cover_image` |
Categories are tags **inside** a collection (a tag belongs to one collection). Each collection gets an automatic
index page at its prefix, and a `collection_list` block can place any collection's list on any page (e.g. a static
"Presentations" page with an intro above the list). Entries with `event_date` sort and split into upcoming/past
when the collection uses that field.

Kind specs (`packages/core/src/kinds.ts`, mirrored into `content_kind_catalog`) state:
| Field | Meaning |
|---|---|
| `code` | `home`, `page`, `landing`, `entry` |
| `fields` | typed fields (text, rich text, date, select, media, link, boolean, number) with `help` text shown in the editor; an entry adds its collection's picks from the field menu |
| `blocks` | which block types the body may use |
| `parents` | which kinds may be its parent in the page tree (none = top level) |
| `in_tree` | path from the page tree (home, page, landing); an entry's path is its collection's `path_prefix` + slug |
| `listable` | appears in archive pages, feeds and search |
| `menu` | may appear in menus |
| `seo` | which SEO fields show |
Template ships kinds `home`, `page`, `landing`, `entry`. Sites add collections in config, not kinds in code.

## 3. Blocks
The body is an ordered list of blocks in `blocks_json`. Template blocks: `rich_text` (Tiptap, sanitized), `heading`,
`image`, `gallery`, `quote`, `embed` (allow-listed providers), `button`, `columns`, `form` (references a
`form_definition`), `snippet` (references a `snippet` by uuid), `code` (escaped, not executed), `divider`.
Each block has a schema (zod) shared by the editor, the API and the renderer.

## 4. Translation groups
- Translations of one piece of content share a `translation_uuid`; one row per locale in that group (trigger-enforced).
- "Create translation" copies the default-locale item into a new draft in the target locale.
- Translation status per item: `missing`, `draft`, `published`, `outdated` (default-locale version published after
  the translation's last publish).
- Menus, snippets, site settings and tags are per locale. Media is shared; alt text and captions are per locale.
- `hreflang` links every published member of a group, plus `x-default` to the default locale.

## 5. Page tree and URL rules
- Pages form a tree per site and locale (`parent_key`). One `home` per site and locale.
- Path = parent path + slug, unless the kind has a `path_prefix`. Slugs: lowercase a-z0-9 and hyphens.
- Changing a published item's path (slug change or move) inserts a 301 into `site_redirect` automatically.
- No delete while children exist. Trash is soft delete; restoring puts the item back at its old path if still free.

## 6. Lifecycle
```
create -> draft (never published: edited in place)
draft  -> published            Publish (human only)
published + edits -> pending draft in draft_json, live version unchanged
pending draft -> published     Publish again
published -> unpublished       Unpublish (human only) or unpublish_at
any -> trash                   soft delete; restore any time
```
- Every save writes a `content_item_log` row: that is the revision history. Revert creates a new draft from an old
  revision; history is never rewritten.
- `publish_at_utc` / `unpublish_at_utc`: the project's cron checks every minute-hour slot it runs (default hourly; a
  site can set a 5-minute cron on Paid) and publishes or unpublishes due items.
- Drafts created or changed by Claude (MCP) set `assistant_touched`; Publish then requires the editor to view the diff.

## 7. Publish = live render + purge (decided)
1. Publish runs one D1 batch: copy draft to live columns, bump `row_version`, write the log row, rebuild the item's
   `search_index` row and `media_usage` rows, and enqueue a `purge_job` with the cache tags to clear.
2. The site Worker renders pages from D1 with `packages/theme`, sending `Cache-Tag` headers:
   `site:<code>`, `locale:<code>`, `item:<uuid>`, `kind:<code>`, `collection:<code>`, `snippet:<uuid>` (for each snippet
   used), `form:<uuid>`, `media:<uuid>`, `menu:header`, `menu:footer`, `settings` (exact lists: `docs/SITE_WORKER.md`).
3. The purge job calls the zone purge API by tag. A snippet, menu or settings change purges every page that carries
   that tag. A failed purge is retried with backoff and shown as "Live, cache clearing".
4. Live within seconds. No build, no CI.

## 8. Snippets, menus, settings
- **Snippets**: reusable blocks (CTA, bio, announcement bar) placed by reference; editing one changes every page.
- **Menus**: per site and locale; `header`, `footer`, plus extras; items point to content items (by uuid, so moves
  never break them) or to external URLs.
- **Site settings**: name, default SEO title pattern and description, default share image, social links, and the
  code-injection allow-list (script origins only; see `AUTH.md`).

## 9. SEO fields
Per item: SEO title, description, canonical override, share image (defaults to the item's first image, then the
site default), `noindex`, JSON-LD type (from the kind). Per site: sitemap (an index of 5,000-URL files past 5,000), robots, feeds (RSS, Atom, JSON Feed) per
site, tag and locale.

## 10. Where-used index
`media_usage` and snippet usage are rebuilt on every save from the item's fields and blocks, so the media library
and snippet screens can show "used on" lists and warn before trashing.

## 11. Search
`search_index` is an FTS5 table holding published title, summary and body text per item and locale, rebuilt on
publish and unpublish. The site's `/search` endpoint queries it (rate-limited) and returns results for that site
and locale only.
