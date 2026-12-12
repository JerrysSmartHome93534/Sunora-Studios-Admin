-- 0016 helpdesk: native help desk skeleton. Mailboxes (one per inbound address), tickets, the messages on a ticket,
-- attachments (R2 keys), and an append-only event log. Schema only: screens, the inbound email path and MCP tools come later
-- (standards/HELPDESK.md; the mail host itself is in standards/EMAIL.md).
-- Rows carry site_key (multi-site) and is_test (set by the Worker from the request host, never by the client).
--
-- Erasure (standards/HELPDESK.md "Erasure"): ticket rows are UPDATEd, never deleted. Blanked in the batch:
--   ticket: subject, requester_email, portal token; ticket_message: from_address, to_address, body_text, body_html;
--   ticket_attachment: filename (the R2 object is deleted by the Worker). Each gets erased_at_utc.
-- ticket_message and ticket_attachment are otherwise append-only: the BEFORE UPDATE guard allows only that blanking,
-- once per row, and refuses every other change with 'append_only'. DELETE is refused with 'append_only'.
-- Ticket references in subjects: ticket_ref = 'T-' || ticket_key, matched as [#T-123].

-- One row per inbound address a site receives help mail on. The inbound Worker looks the recipient up here.
CREATE TABLE mailbox (
  mailbox_key INTEGER PRIMARY KEY,
  mailbox_uuid TEXT NOT NULL UNIQUE CHECK (length(mailbox_uuid) = 36),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  address TEXT NOT NULL CHECK (length(address) <= 320 AND instr(address, '@') > 1 AND address = lower(address)),
  display_name TEXT NOT NULL DEFAULT '' CHECK (length(display_name) <= 200),
  default_status_code TEXT NOT NULL DEFAULT 'new' CHECK (default_status_code IN ('new', 'open')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  UNIQUE (site_key, address)
) STRICT;
-- Optimistic locking: a stale row_version is refused; otherwise bump version and modified time.
CREATE TRIGGER mailbox_row_version AFTER UPDATE ON mailbox BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE mailbox SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE mailbox_key = NEW.mailbox_key;
END;
-- No hard deletes.
CREATE TRIGGER mailbox_no_delete BEFORE DELETE ON mailbox BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;

-- One row per ticket. mailbox_key is NULL for manual, form and portal tickets. message_key links the form submission
-- a ticket was made from. assignee is an operator email (no FK: operators come from Cloudflare Access).
-- portal_token_hash_sha256 holds only the hash of the requester's 72 h portal link; a new link overwrites it.
CREATE TABLE ticket (
  ticket_key INTEGER PRIMARY KEY,
  ticket_uuid TEXT NOT NULL UNIQUE CHECK (length(ticket_uuid) = 36),
  ticket_ref TEXT GENERATED ALWAYS AS ('T-' || ticket_key) VIRTUAL,
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  mailbox_key INTEGER REFERENCES mailbox (mailbox_key),
  subject TEXT NOT NULL DEFAULT '' CHECK (length(subject) <= 500),
  status_code TEXT NOT NULL DEFAULT 'new' CHECK (status_code IN ('new', 'open', 'waiting', 'closed', 'spam')),
  priority_code TEXT NOT NULL DEFAULT 'normal' CHECK (priority_code IN ('low', 'normal', 'high', 'urgent')),
  source_code TEXT NOT NULL CHECK (source_code IN ('email', 'form', 'manual', 'portal')),
  contact_key INTEGER REFERENCES contact (contact_key),
  message_key INTEGER REFERENCES messages (message_key),
  requester_email TEXT NOT NULL DEFAULT '' CHECK (length(requester_email) <= 320),
  assignee TEXT CHECK (assignee IS NULL OR (length(assignee) <= 320 AND instr(assignee, '@') > 1)),
  portal_token_hash_sha256 TEXT CHECK (portal_token_hash_sha256 IS NULL OR (length(portal_token_hash_sha256) = 64 AND portal_token_hash_sha256 NOT GLOB '*[^0-9a-f]*')),
  portal_token_expires_at_utc TEXT,
  last_activity_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  closed_at_utc TEXT,
  erased_at_utc TEXT,
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  modified_by TEXT NOT NULL DEFAULT 'system',
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at_utc TEXT,
  CHECK ((portal_token_hash_sha256 IS NULL) = (portal_token_expires_at_utc IS NULL)),
  CHECK (status_code <> 'closed' OR closed_at_utc IS NOT NULL),
  CHECK (source_code <> 'email' OR mailbox_key IS NOT NULL OR erased_at_utc IS NOT NULL)
) STRICT;
-- Ticket list per site and status, most recent activity first.
CREATE INDEX ticket_site_status_activity ON ticket (site_key, status_code, last_activity_at_utc DESC) WHERE deleted_at_utc IS NULL;
-- Assignee queue: one operator's open work, most recent activity first.
CREATE INDEX ticket_assignee_queue ON ticket (assignee, last_activity_at_utc DESC) WHERE assignee IS NOT NULL AND status_code IN ('new', 'open', 'waiting') AND deleted_at_utc IS NULL;
-- Portal page: find the ticket by the hash of the link token.
CREATE UNIQUE INDEX ticket_portal_token ON ticket (portal_token_hash_sha256) WHERE portal_token_hash_sha256 IS NOT NULL;
-- Contact screen: tickets of one person; erasure and merge find them here.
CREATE INDEX ticket_contact ON ticket (contact_key) WHERE contact_key IS NOT NULL;
-- Form message to ticket: one ticket per form message ("already converted" check).
CREATE UNIQUE INDEX ticket_message_key ON ticket (message_key) WHERE message_key IS NOT NULL;
-- Optimistic locking: a stale row_version is refused; otherwise bump version and modified time.
CREATE TRIGGER ticket_row_version AFTER UPDATE ON ticket BEGIN
  SELECT RAISE(ABORT, 'stale_row_version') WHERE NEW.row_version IS NOT OLD.row_version;
  UPDATE ticket SET row_version = OLD.row_version + 1, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ticket_key = NEW.ticket_key;
END;
-- No hard deletes.
CREATE TRIGGER ticket_no_delete BEFORE DELETE ON ticket BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
-- Mailbox and linked form message must belong to the same site as the ticket (insert).
CREATE TRIGGER ticket_site_guard_insert BEFORE INSERT ON ticket
WHEN (NEW.mailbox_key IS NOT NULL AND (SELECT site_key FROM mailbox WHERE mailbox_key = NEW.mailbox_key) IS NOT NEW.site_key)
  OR (NEW.message_key IS NOT NULL AND (SELECT site_key FROM messages WHERE message_key = NEW.message_key) IS NOT NEW.site_key)
BEGIN SELECT RAISE(ABORT, 'ticket_site_mismatch'); END;
-- Same rule on update.
CREATE TRIGGER ticket_site_guard_update BEFORE UPDATE OF site_key, mailbox_key, message_key ON ticket
WHEN (NEW.mailbox_key IS NOT NULL AND (SELECT site_key FROM mailbox WHERE mailbox_key = NEW.mailbox_key) IS NOT NEW.site_key)
  OR (NEW.message_key IS NOT NULL AND (SELECT site_key FROM messages WHERE message_key = NEW.message_key) IS NOT NEW.site_key)
BEGIN SELECT RAISE(ABORT, 'ticket_site_mismatch'); END;

-- One row per email or note on a ticket. Append-only; erasure blanks addresses and bodies once (see header).
-- rfc_message_id / in_reply_to / references_text are kept after erasure: they carry no personal text and keep
-- re-delivered mail deduplicated. email_outbox_key links an outbound reply to the queued send.
CREATE TABLE ticket_message (
  ticket_message_key INTEGER PRIMARY KEY,
  ticket_message_uuid TEXT NOT NULL UNIQUE CHECK (length(ticket_message_uuid) = 36),
  ticket_key INTEGER NOT NULL REFERENCES ticket (ticket_key),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  direction_code TEXT NOT NULL CHECK (direction_code IN ('in', 'out', 'note')),
  from_address TEXT NOT NULL DEFAULT '' CHECK (length(from_address) <= 320),
  to_address TEXT NOT NULL DEFAULT '' CHECK (length(to_address) <= 1000),
  body_text TEXT NOT NULL DEFAULT '' CHECK (length(body_text) <= 100000),
  body_html TEXT CHECK (body_html IS NULL OR length(body_html) <= 200000),
  rfc_message_id TEXT CHECK (rfc_message_id IS NULL OR (rfc_message_id <> '' AND length(rfc_message_id) <= 998)),
  in_reply_to TEXT CHECK (in_reply_to IS NULL OR length(in_reply_to) <= 998),
  references_text TEXT NOT NULL DEFAULT '' CHECK (length(references_text) <= 5000),
  email_outbox_key INTEGER REFERENCES email_outbox (email_outbox_key),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  erased_at_utc TEXT
) STRICT;
-- Thread view: one ticket's messages in order.
CREATE INDEX ticket_message_ticket ON ticket_message (ticket_key, ticket_message_key);
-- Dedupe and thread match: a Message-ID is stored once per site; INSERT ... ON CONFLICT DO NOTHING. Also the In-Reply-To lookup.
CREATE UNIQUE INDEX ticket_message_rfc_id ON ticket_message (site_key, rfc_message_id) WHERE rfc_message_id IS NOT NULL;
-- Delivery status of a reply: find the message that owns an outbox row.
CREATE INDEX ticket_message_outbox ON ticket_message (email_outbox_key) WHERE email_outbox_key IS NOT NULL;
-- A message must carry the same site as its ticket.
CREATE TRIGGER ticket_message_site_guard BEFORE INSERT ON ticket_message
WHEN (SELECT site_key FROM ticket WHERE ticket_key = NEW.ticket_key) IS NOT NEW.site_key
BEGIN SELECT RAISE(ABORT, 'ticket_site_mismatch'); END;
-- Append-only except erasure: erased_at_utc may go from NULL to a time, with the four personal fields blanked.
CREATE TRIGGER ticket_message_append_only BEFORE UPDATE ON ticket_message
WHEN OLD.erased_at_utc IS NOT NULL OR NEW.erased_at_utc IS NULL
  OR NEW.ticket_message_key IS NOT OLD.ticket_message_key OR NEW.ticket_message_uuid IS NOT OLD.ticket_message_uuid
  OR NEW.ticket_key IS NOT OLD.ticket_key OR NEW.site_key IS NOT OLD.site_key OR NEW.direction_code IS NOT OLD.direction_code
  OR NEW.rfc_message_id IS NOT OLD.rfc_message_id OR NEW.in_reply_to IS NOT OLD.in_reply_to
  OR NEW.references_text IS NOT OLD.references_text OR NEW.email_outbox_key IS NOT OLD.email_outbox_key
  OR NEW.is_test IS NOT OLD.is_test OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at_utc IS NOT OLD.created_at_utc
  OR NEW.from_address <> '' OR NEW.to_address <> '' OR NEW.body_text <> '' OR NEW.body_html IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
-- No hard deletes.
CREATE TRIGGER ticket_message_no_delete BEFORE DELETE ON ticket_message BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Files on a message. r2_key is versioned like media: <ticket_message_uuid>/v1/<n>, never overwritten.
-- Append-only except erasure, which blanks filename and sets erased_at_utc (the Worker deletes the R2 object).
CREATE TABLE ticket_attachment (
  ticket_attachment_key INTEGER PRIMARY KEY,
  ticket_attachment_uuid TEXT NOT NULL UNIQUE CHECK (length(ticket_attachment_uuid) = 36),
  ticket_message_key INTEGER NOT NULL REFERENCES ticket_message (ticket_message_key),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  r2_key TEXT NOT NULL UNIQUE CHECK (r2_key <> '' AND length(r2_key) <= 400 AND r2_key GLOB '*/v[0-9]*/*'),
  filename TEXT NOT NULL CHECK (length(filename) <= 255),
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream' CHECK (length(content_type) <= 200),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  erased_at_utc TEXT
) STRICT;
-- Message view: attachments of one message.
CREATE INDEX ticket_attachment_message ON ticket_attachment (ticket_message_key);
-- Append-only except erasure: erased_at_utc NULL to a time with filename blanked.
CREATE TRIGGER ticket_attachment_append_only BEFORE UPDATE ON ticket_attachment
WHEN OLD.erased_at_utc IS NOT NULL OR NEW.erased_at_utc IS NULL OR NEW.filename <> ''
  OR NEW.ticket_attachment_key IS NOT OLD.ticket_attachment_key OR NEW.ticket_attachment_uuid IS NOT OLD.ticket_attachment_uuid
  OR NEW.ticket_message_key IS NOT OLD.ticket_message_key OR NEW.site_key IS NOT OLD.site_key OR NEW.r2_key IS NOT OLD.r2_key
  OR NEW.content_type IS NOT OLD.content_type OR NEW.size_bytes IS NOT OLD.size_bytes
  OR NEW.is_test IS NOT OLD.is_test OR NEW.created_at_utc IS NOT OLD.created_at_utc
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
-- No hard deletes.
CREATE TRIGGER ticket_attachment_no_delete BEFORE DELETE ON ticket_attachment BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Append-only log of what happened to a ticket. from_value / to_value are text (status codes, assignee emails,
-- merged ticket uuid). actor is an operator email, 'requester', or 'system'. Never holds message bodies.
CREATE TABLE ticket_event (
  ticket_event_key INTEGER PRIMARY KEY,
  ticket_key INTEGER NOT NULL REFERENCES ticket (ticket_key),
  site_key INTEGER NOT NULL REFERENCES site_catalog (site_key),
  event_code TEXT NOT NULL CHECK (event_code IN ('created', 'status_change', 'priority_change', 'assign', 'merge', 'reply_queued', 'portal_link_issued', 'portal_view', 'portal_reply', 'erase')),
  actor TEXT NOT NULL DEFAULT 'system' CHECK (length(actor) <= 320),
  from_value TEXT NOT NULL DEFAULT '' CHECK (length(from_value) <= 500),
  to_value TEXT NOT NULL DEFAULT '' CHECK (length(to_value) <= 500),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- Ticket history screen: one ticket's events, newest first.
CREATE INDEX ticket_event_ticket ON ticket_event (ticket_key, ticket_event_key DESC);
-- Append-only: no UPDATE.
CREATE TRIGGER ticket_event_no_update BEFORE UPDATE ON ticket_event BEGIN SELECT RAISE(ABORT, 'append_only'); END;
-- No hard deletes.
CREATE TRIGGER ticket_event_no_delete BEFORE DELETE ON ticket_event BEGIN SELECT RAISE(ABORT, 'append_only'); END;
