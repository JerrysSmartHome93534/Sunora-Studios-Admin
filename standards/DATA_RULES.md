# DATA_RULES -- how data is stored

Database: **one D1 database per project** (`resources.d1`), shared by the admin and site Workers.
Files: **one R2 bucket** (`resources.r2_media`). Rule from Neighborhood Blocks v5: *D1 guarantees the data, the Worker
decides the business.*

## Rules enforced in SQL (triggers), not in app code
- `row_version` on every editable table. Triggers bump it with `modified_at_utc`; a write with a stale version is
  refused, and the API answers **409**.
- **No hard deletes.** Triggers refuse `DELETE`. Removing is `deleted_at_utc` (soft delete) or a status change.
- **Append-only logs.** `*_log` and `audit_log` refuse UPDATE and DELETE.
- **Path changes make redirects.** Changing a published page's path inserts a 301 into `site_redirect` automatically.
- Tree rules: one home page per site, a parent must be on the same site, no delete while children exist.

## Naming (Armando conventions)
- `<table>_key` integer is internal only. `<table>_uuid` (UUID v7) is the only id in APIs, URLs and MCP.
- Catalog/lookup columns end `_code`. Timestamps end `_at_utc`, stored UTC.
- Flexible data in JSON columns (`fields_json`, `blocks_json`, `draft_json`) instead of child tables: fewer rows,
  fewer writes.

## Drafts
A published item keeps pending edits in `draft_json` until Publish. A never-published item is edited in place.

## Media keys
R2 keys are versioned: `<media_uuid>/v<n>/<variant>.<ext>`. Replacing a file writes `v<n+1>`; pages switch to it on
the next save or publish; the old version is removed only when `media_usage` shows nothing references it.

## Erasure
Erasing a contact removes their identities, notes and touch log and blanks the name, email and body of their
`messages` and `signups` rows (`contacts.erase_messages: true` default). The suppression hash is kept so they are
never re-added.

## Test vs real data
Every row the public can create carries `is_test` (or `data_source`), set **server-side** from the request's host:
preview and dev hosts are test. The client never decides (Neighborhood Blocks `admin.default_data_source()`).
Reports filter test data out by default.

## Migrations
- `database/migrations/NNNN_name.sql`, numbered, never edited after they ship. Template `0001`-`0999`, sites `1000+` (`docs/ADAPTING.md`).
- Each index costs one extra write per row written: add one only with a comment saying which query needs it.
- Before applying remotely: `tools/backup-d1.sh` into `09_backups/db/`, prove the migration on local workerd
  (`--persist-to`) against that copy, then `migrations apply --remote`.
- Deploy refuses while remote migrations are pending.
- Table rebuilds (rename-into-place) need the foreign-key pragma caveat handled; check row counts before and after.

## Tests
`database/test-d1.ts` runs the real migrations on `node:sqlite` and mimics D1 quirks (for example LIKE patterns over
50 bytes throw). `test-r2.ts` is an in-memory bucket. Unit tests never touch Cloudflare.

## Backups
`tools/backup-d1.sh` on a schedule from JDEV/JNODE into `09_backups/db/`: table by table through the D1 query API
(`wrangler d1 export` refuses FTS5 virtual tables; `search_index*` is skipped and rebuilt with
`tools/rebuild-search.mjs`). Find tables from the catalog (`sqlite_master`), never a hard-coded list. D1 Time Travel keeps 30 days on Paid; it is not a backup.
Copy into Postgres on JNODE for heavy querying (D1 is for writing).

## Baseline tables (migration 0001 onward)
| Group | Tables |
|---|---|
| core | `settings`, `meta`, `audit_log`, `site_catalog`, `site_setting`, `site_redirect`, `release`, `job_run`, `user_preference` (each person's View-panel look) |
| analytics | `analytics_sites`, `analytics_daily`, `visit_daily_dim`, `visit_daily_vitals`, `visit_daily_path_vitals` |
| inbox | `messages`, `signups`, `form_limits` |
| contacts | `contact`, `contact_identity`, `contact_consent_log`, `contact_suppression`, `contact_touch_log`, `contact_match_queue`, `contact_import_staging` |
| content | `content_kind_catalog`, `content_item` (+ `locale_code`, `translation_uuid`, `publish_at_utc`, `unpublish_at_utc`), `content_item_log` (revisions), `board_cards`, `snippet`, `tag`, `content_tag`, `author`, `menu`, `menu_item`, `preview_token` |
| forms | `form_definition` (fields as JSON, zod spec); submissions go to `messages` with a `form_uuid` |
| media | `media` (images and documents), `media_usage` (rebuilt on save) |
| ops | `mcp_tool_call`, `table_count_snapshot`, `email_outbox`, `purge_job` (cache tags to purge, status, attempts) |
| search | `search_index` (FTS5: published title, summary, body per item and locale) |
| locales | `site_locale` (site, locale_code, is_default) |
| helpdesk (0016) | `mailbox`, `ticket`, `ticket_message` (append-only), `ticket_attachment` (append-only), `ticket_event` (append-only) |
| crm (0017) | `organization`, `contact_organization`, `contact_note` |
| booking (0018) | `booking_type`, `availability_rule`, `booking` |
Source: Armando `website_armando_rivera/database/migrations/0001-0015`; `release`, `job_run`,
`table_count_snapshot`, `email_outbox` from Neighborhood Blocks v5.
