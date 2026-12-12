# BOOKING -- visitors book appointments and meetings

Status: **skeleton only** (schema `database/migrations/0018_booking.sql`, this note). No screens, no public form, no emails yet.

## Purpose
A visitor picks a time on a site and asks for a meeting or appointment. The owner sees and confirms it in the admin.
Multi-site: every row carries `site_key`; a booking type belongs to one site.

## Flag
`modules.booking` in `site.config.jsonc`: **on by default**. Until the screens exist, the admin shows a placeholder
screen "Bookings". Turning it off hides the screen and the public form; data stays.

## Tables
| Table | One row is | Key columns |
|---|---|---|
| `booking_type` | something bookable, e.g. "30 minute intro call" | `site_key`, `name`, `slug` (unique per site), `duration_minutes`, `buffer_minutes`, `location` (text or URL), `is_active`, `max_per_day` (empty = no cap) |
| `availability_rule` | one opening window in a week | `booking_type_key`, `weekday` 0 (Sun) to 6, `start_local_time`/`end_local_time` ("HH:MM"), `timezone` (IANA), `valid_from`/`valid_to` (dates, optional) |
| `booking` | one request or appointment | `site_key`, `booking_type_key`, `contact_key` (optional), `name`, `email`, `start_at_utc`, `end_at_utc`, `status_code`, cancel token hash + expiry, `notes`, `is_test`, `erased_at_utc` |

Status: `requested`, `confirmed`, `cancelled`, `no_show`, `done`. Only `requested` and `confirmed` hold a slot.
All three tables follow `DATA_RULES.md`: `row_version`, no hard deletes (retire a type with `is_active = 0`, cancel a
booking by status), UUIDs in APIs.

## Booking flow
1. Public form posts to the site Worker. Server-side Turnstile check, then the `form_limits` per-IP rate limit
   (same as the contact form). `is_test` is set from the request host, never by the client.
2. Slot list: for a date range, take each rule's windows, cut them into steps of `duration_minutes` plus
   `buffer_minutes`, drop past slots, drop slots that overlap a live booking, honour `max_per_day`. Computed in the
   Worker; nothing is stored per slot.
3. Insert the booking (`requested`) in one D1 batch with its confirmation email. Contact link: match or create the
   `contact` by email the way the contact form does; `contact_key` stays empty if unsure.
4. Owner confirms or cancels in the admin (status change; sends an email).
5. Reminder email: queued in `email_outbox` with `next_attempt_at_utc` set to the reminder time (default 24 h before).
   Cancelling a booking sets its queued reminder to `cancelled`.
6. Self-service cancel link, same pattern as 72 h hashed preview links: the email carries a random token; only its
   SHA-256 is stored (`cancel_token_hash_sha256`) with `cancel_token_expires_at_utc` (default: the start time). The
   link works once; on use the status becomes `cancelled` and the hash is cleared. Expired hashes are cleared by cron.

## Double booking
- SQL: partial unique index `booking_live_slot` on (`booking_type_key`, `start_at_utc`) for live statuses. Two
  requests for the same start cannot both succeed; the second gets a constraint error and the API answers 409.
- API: overlap with a different start (different durations, buffers, `max_per_day`) is **not** enforced in SQL. The
  API checks it in the same batch as the insert. A trigger `booking_same_site` also rejects a type from another site.
- Slots are computed on one type. Two types sharing one person's calendar are not cross-checked (see Next).

## Time zones
Bookings store UTC (`*_at_utc`, ISO 8601 with `Z`). Rules store local wall-clock time and an IANA zone, so "09:00
Chicago" stays 09:00 across daylight saving; the Worker converts each rule window to UTC for the date asked.
Local times that do not exist or happen twice on a change day are skipped (first occurrence wins). The form shows
times in the visitor's zone and names it.

## D1 write cost per booking
| Step | Rows written |
|---|---|
| booking insert (+ 3 indexes) | 1 row, about 4 writes |
| contact match/create (new contact) | about 2 to 4 |
| confirmation + reminder emails | 2 (`email_outbox`; each state change adds more) |
| form_limits counter | 1 |
| owner confirm + cancel/reminder updates | 2 to 3 |
About 10 to 15 D1 writes per booking end to end. Reading slots writes nothing. Against the shared daily allowance
(`LIMITS.md`) this is small; run `cf-free-budget` before any bulk import.

## Reserved MCP tools (not built)
| Tool | Kind | Purpose |
|---|---|---|
| `list_bookings` | read | bookings by site, status, date range |
| `create_booking` | write | add a booking for a contact (owner side); same overlap check as the form |
No publish, no delete tools (`MCP.md`).

## Scope
| When | What |
|---|---|
| Now | Schema (0018), this note, `modules.booking` flag and placeholder screen |
| Next | Types and rules editor, slot list, public form, confirmation/reminder emails, cancel link, bookings list |
| Later | Blackout dates (holidays), several people/resources, cross-type conflicts, intake questions (`fields_json`), calendar sync |
| Out | Payments and deposits, video-meeting hosting, group/class bookings |

## Open question: calendar sync (undecided)
| Option | Gives | Cost |
|---|---|---|
| ICS feed (read-only URL per site, signed token) | owner sees bookings in any calendar app | low; one Worker route |
| ICS attachment in emails | visitor adds the event | low |
| Google Calendar API (OAuth) | two-way, busy times block slots | high: OAuth, token storage, review |
| Microsoft Graph (OAuth) | same for Outlook | high |
| CalDAV | open standard, two-way | medium to high; uneven server support |
Leaning (not decided): ICS feed and ICS attachment first; two-way sync only if asked. Needs Jerry's decision.
