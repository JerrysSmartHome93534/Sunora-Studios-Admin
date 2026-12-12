# CRM -- organizations, roles and notes on top of contacts

Status: **skeleton** (schema `database/migrations/0017_crm.sql`, this spec; no screens or API yet).
Flag: `modules.crm` in `site.config.jsonc`, **on by default** like every module. Until built, the nav shows one
placeholder screen, "Organizations", saying what is coming. Turning the flag off hides nav, routes and MCP tools.

## What CRM adds beyond contacts
`contacts` (0004) already holds people, identities, consent, suppression, touches, duplicates and CSV import. CRM adds:

| New | Why |
|---|---|
| Organizations | Group people by company, band, outlet or school |
| Person-to-organization links with a role | One person can belong to several; one is primary |
| Notes on a person | Free text with author and pin, kept apart from the 5000-character `contact.notes` field |
| One timeline per person | Everything that happened with them, in one list |

0004 tables are not changed. Contacts are project-wide (no `site_key`), so CRM tables carry none either.

## Tables (0017)
| Table | Holds | Rules in SQL |
|---|---|---|
| `organization` | name, website, notes, `status_code` (prospect, active, partner, former, other) | soft delete; row_version; no hard delete |
| `contact_organization` | contact, organization, `role_title`, `is_primary` | one live link per pair; one live primary per person; soft delete; delete allowed only in the erasure batch |
| `contact_note` | contact, optional organization, `body`, `author`, `is_pinned` | soft delete; row_version; no hard delete, ever |

All three have `_uuid`, `is_test`, `modified_by`, `row_version`, UTC timestamps. Ending a link or removing a note sets
`deleted_at_utc`. A merged contact's links and notes stay on the old `contact_key`; reads resolve
`merged_into_contact_key`, as 0004 already does for touches.

## Per-contact timeline (view spec, nothing stored)
Built as a `UNION ALL` at read time. No copy table, so nothing to keep in sync or erase.

| Source | Table | Event text |
|---|---|---|
| Message | `messages` (via `contact_touch_log`) | Sent a message: subject |
| Signup | `signups` (via `contact_touch_log`) | Signed up: form or list |
| Touch | `contact_touch_log` | Other touches (import, manual) |
| Note | `contact_note` | Note by author (pinned flag) |
| Ticket | `ticket`, `ticket_message` (HELPDESK.md) | Ticket opened, replied, closed |
| Booking | `booking` (BOOKING.md) | Booked, moved, cancelled |

Tickets and bookings join by the contact's uuid or email identity. No foreign keys, so a site with those modules off
still loads CRM. A source whose module is off is left out of the union.

| Column | Meaning |
|---|---|
| `event_at_utc` | When it happened |
| `source_code` | message, signup, touch, note, ticket, booking |
| `source_uuid` | Row id, for the link to the full item |
| `summary` | One line, at most 200 characters, no message bodies |
| `site_code` | Site it came from, if any |
| `is_test` | Hidden by default |

Sort: `event_at_utc DESC, source_uuid DESC`. Paging: keyset, `?before=<event_at_utc>|<source_uuid>`, 50 rows a page,
never OFFSET. Each source is limited to its own page size before the union, so a long history stays cheap.

## Erasure
Same batch and same meta gate as 0004; matches `contacts.erase_messages` (default true).

| Data | Action |
|---|---|
| `contact_organization` rows of the person | deleted (they say who the person is) |
| `contact_note` rows of the person | `body` and `author` blanked, row kept |
| `organization` | untouched; not personal data |
| Timeline | nothing to erase; the sources are erased as DATA_RULES.md says |

## Reserved MCP tools (not built)
| Tool | Kind | Does |
|---|---|---|
| `get_timeline` | read | Timeline page of one contact by uuid |
| `add_note` | write | Add a note to a contact; goes to `audit_log` |

No publish tool, no delete tool (`standards/MCP.md`).

## Scope
| When | What |
|---|---|
| Now | Tables, this spec, `modules.crm` flag, placeholder screen |
| Next | Organizations list and detail; link people; notes on the contact screen; timeline; two MCP tools |
| Later | Organization merge, org import from CSV, tags on organizations, follow-up reminders |
| Out | Sales pipelines, deals, paid tiers |

## Open questions
- Does the timeline show private notes to every admin, or only to their author?
- Should a ticket or booking from an unknown email create a contact, or only attach to an existing one?
- Is one primary organization per person enough, or do we need dates for past roles?
- Should an organization have its own identities (shared email, phone)?
