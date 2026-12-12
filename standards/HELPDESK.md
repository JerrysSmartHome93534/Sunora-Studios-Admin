# HELPDESK -- native help desk (skeleton)

One place to answer people: email to a site's help inbox, form messages, manual entries and a public support portal all
become **tickets**. This file is the design; migration `0016_helpdesk.sql` is the schema. **Now = schema and this
document only**: no screens, no inbound Worker, no MCP tools. Mail hosting (real mailboxes, how inbound mail reaches the
Worker) is decided in `EMAIL.md`; this file only says what happens once a message arrives.

## 1. Module flag
`modules.helpdesk` in `site.config.jsonc`: **on by default** like every module. Tickets have no nav entry of their own:
they will show inside **Inbox** (People area, `/messages`, `g i`) next to form messages, one queue to answer people.
Setting it `false` hides tickets in Inbox and the reserved MCP tools; tables stay (empty). Operators: owner,
small team, client site owners; Cloudflare Access decides who gets in (`AUTH.md`), `ticket.assignee` is just an email.

## 2. Tables (migration 0016)
| Table | One row is | Rules |
|---|---|---|
| `mailbox` | an inbound address of a site | unique (site, address), lower-case, `is_active`, `default_status_code` new/open; row_version, soft delete |
| `ticket` | one conversation | status new/open/waiting/closed/spam; priority low/normal/high/urgent; source email/form/manual/portal; row_version, soft delete |
| `ticket_message` | an email in, an email out, or an internal note | append-only except erasure; unique (site, `rfc_message_id`) |
| `ticket_attachment` | a file on a message | R2 key `<message uuid>/v1/<n>`, never overwritten; append-only except erasure |
| `ticket_event` | status change, assign, merge, portal view... | append-only log, no body text |

All rows carry `site_key` and `is_test` (set server-side from the host, `DATA_RULES.md`). `ticket_ref` (`T-<ticket_key>`)
is a generated column used only in subjects (`[#T-123]`); APIs, URLs and MCP use `ticket_uuid`.
Guards in SQL: a ticket's mailbox and form message must be on the ticket's site; a message must carry its ticket's
site; `closed` needs `closed_at_utc`; portal hash and expiry are set together or both empty.

## 3. Email to ticket
1. Inbound mail arrives by the path chosen in `EMAIL.md`. The Worker finds the `mailbox` by recipient and site; unknown
   or inactive address: drop and log, no ticket.
2. **Dedupe**: insert the message with `ON CONFLICT DO NOTHING` on (site, `rfc_message_id`). Re-delivery changes nothing.
3. **Thread match**, first hit wins: (a) `In-Reply-To`, then each id in `References`, looked up in `ticket_message`
   (same site); (b) a `[#T-123]` token in the subject, only if the sender is the ticket's requester or a known operator;
   (c) otherwise a **new ticket** with the mailbox's `default_status_code`, `source_code = 'email'`.
4. A reply on a `closed` ticket reopens it (`open`, `closed_at_utc` cleared, event logged). `spam` stays `spam`.
5. Link `contact_key` by `requester_email` through the contact identities (`0004`); no match leaves it NULL (no
   contact is created by a ticket alone).
6. Large bodies and attachments: text beyond the column caps is truncated with the full raw mail kept in R2;
   attachments go to R2 first, then rows (so a failed upload leaves no row).

## 4. Manual and form tickets
- **Manual**: an operator creates a ticket (`source_code = 'manual'`, no mailbox, requester email typed in).
- **Form**: a `messages` row (`0003`) can be **converted**: `message_key` is set, the body becomes the first
  `in` message, the form message goes to `replied` or stays as is. One ticket per form message (unique index).
  Auto-convert for chosen forms is a Next item.
- **Portal**: see section 6.

## 5. Replies
An operator reply is a `ticket_message` (`out`) plus an `email_outbox` row (`0009`) in one batch; `email_outbox_key`
links them. Headers: `In-Reply-To` = last inbound id, `References` = chain, subject carries `[#T-123]`. The sender
drains `email_outbox` as for every other mail; delivery state is read from the outbox row, not copied. `note` messages
are internal and never mailed. `waiting` = we answered, waiting on the requester; a requester reply moves it to `open`.

## 6. Public support portal
Requester submits the site's support form (rate limited like other forms, Turnstile server-side). A `source_code =
'portal'` ticket is created and the requester gets an email with a link containing a random token. Same pattern as
`preview_token` (`AUTH.md`): only the **SHA-256 hash** is stored (`portal_token_hash_sha256`), expiry **72 h**
(`portal_token_expires_at_utc`). The link shows status and the public thread (never `note`s) and accepts a reply.
Expired link: the requester asks for a new one by email address; issuing a new link overwrites the hash, which
revokes the old one. Views and replies are logged as `portal_view` / `portal_reply` events (view events are
sampled to one per hour per ticket to save writes).

## 7. Assignment and statuses
| Status | Meaning | Next |
|---|---|---|
| `new` | nobody has looked | open, spam |
| `open` | being worked | waiting, closed |
| `waiting` | answered, waiting on requester | open, closed |
| `closed` | done (`closed_at_utc` set) | open (reopen) |
| `spam` | junk; hidden from default lists | open |

`assignee` is nullable; the queue is "mine, not closed". Every status, priority or assignee change writes a
`ticket_event`. `last_activity_at_utc` moves on any message in or out. Transition order is enforced by the API (the
database only enforces valid codes). Merge: the survivor keeps its uuid, the merged ticket is set `closed`
and a `merge` event names the survivor; messages are not moved (append-only).

## 8. Erasure
Follows the contact pattern (`DATA_RULES.md` "Erasure"): rows are **never deleted**; personal text is blanked.
Per ticket: `ticket.subject` and `requester_email` set to `''`, portal hash and expiry cleared, `erased_at_utc` set;
`ticket_message` address and body fields blanked and `erased_at_utc` set; `ticket_attachment` filename blanked, `erased_at_utc` set,
R2 object deleted; an `erase` event is logged. Message-ID headers stay (no personal text, keeps dedupe working).
SQL triggers allow exactly this one blanking per row and refuse any other change to messages and attachments with
`append_only`. Erasing a contact (`contacts.erase_messages`) runs the same batch for tickets with that `contact_key`.

## 9. D1 write cost (estimate; `LIMITS.md`)
Cost = rows x (1 + indexes touched). One inbound email on an existing ticket: `ticket_message` 1 + 3 indexes (ticket,
rfc id; outbox NULL not indexed) = ~3, `ticket` update 1 + its indexes touched (activity, assignee queue) = ~3, `ticket`
version bump trigger 1, `ticket_event` 1 + 1 = 2 (only if status changes). **About 7 to 10 rows written.** A new ticket
adds the insert (1 + up to 5 indexes) plus the `created` event: about 15. Each attachment: 2 rows. At 100 emails a day
that is 1,000 writes a day, 0.1% of the 100k/day account allowance. Run `cf-free-budget --need-d1-writes N` before any
bulk import of old mail. Spam bursts are the risk: rate limit by sender and drop before writing.

## 10. Reserved MCP tools (not built; `MCP.md` rules apply: no publish, no delete)
| Tool | Kind | Notes |
|---|---|---|
| `list_tickets` | read | filter by site, status, assignee; uuids only |
| `get_ticket` | read | ticket + messages; skips erased text |
| `create_ticket` | write | `modified_by = 'assistant:<name>'`, counts toward the MCP daily cap |
| `draft_reply` | write | saves a **draft** note only; a human sends it |

## 11. Scope
| When | In |
|---|---|
| **Now** | schema 0016, this document, module flag |
| **Next** | inbound Worker, ticket list and thread screens, reply via outbox, manual tickets, form conversion, erasure batch, portal |
| **Later** | canned replies, saved views, auto-convert forms, collision warning, MCP tools, attachments scan |
| **Out** | SLAs, reports and approval workflows unless asked; chat, phone, social channels |

## 12. Open questions
1. How does inbound mail reach the Worker (`EMAIL.md`)? That sets the dedupe and raw-mail storage steps.
2. One shared inbox per site or one per operator? Schema allows both; the screens assume per site.
3. Should `assignee` become a table of operators once roles exist (`AUTH.md`: no roles by default)?
4. Retention: keep closed tickets forever, or blank text after N months? Not decided; nothing deletes today.
5. Does the portal need a requester login later, or is the emailed link enough?
