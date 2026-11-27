-- 0009 ops: MCP call telemetry, nightly table row counts, and the email outbox (provider chosen later).

-- One row per MCP tool call (standards/MCP.md "Telemetry"). Arguments are never stored. Append-only.
CREATE TABLE mcp_tool_call (
  mcp_tool_call_key INTEGER PRIMARY KEY,
  tool_code TEXT NOT NULL CHECK (tool_code <> '' AND tool_code NOT GLOB '*[^a-z0-9_]*'),
  actor TEXT NOT NULL,
  status_code TEXT NOT NULL CHECK (status_code IN ('ok', 'error', 'denied', 'rate_limited')),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  bytes_out INTEGER NOT NULL DEFAULT 0 CHECK (bytes_out >= 0),
  at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
-- MCP usage KPI: calls per day and tool over the last 30 days.
CREATE INDEX mcp_tool_call_at ON mcp_tool_call (at_utc);
CREATE TRIGGER mcp_tool_call_no_update BEFORE UPDATE ON mcp_tool_call BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER mcp_tool_call_no_delete BEFORE DELETE ON mcp_tool_call BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- Nightly row count per table (tables found from sqlite_master, never a hard-coded list). Data-health trend.
CREATE TABLE table_count_snapshot (
  snapshot_date TEXT NOT NULL CHECK (snapshot_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  table_name TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  PRIMARY KEY (snapshot_date, table_name)
) STRICT, WITHOUT ROWID;

-- Outgoing email. With email.provider = null mail waits here; a sender drains it later. Failed sends stay
-- 'queued' with attempts + 1 and a later next_attempt_at_utc; 'failed' = gave up.
CREATE TABLE email_outbox (
  email_outbox_key INTEGER PRIMARY KEY,
  email_outbox_uuid TEXT NOT NULL UNIQUE CHECK (length(email_outbox_uuid) = 36),
  site_key INTEGER REFERENCES site_catalog (site_key),
  to_address TEXT NOT NULL CHECK (instr(to_address, '@') > 1),
  subject TEXT NOT NULL CHECK (length(subject) <= 500),
  body_text TEXT NOT NULL,
  body_html TEXT,
  template_code TEXT,
  status_code TEXT NOT NULL DEFAULT 'queued' CHECK (status_code IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_error TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT,
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at_utc TEXT
) STRICT;
-- Sender: queued mail that is due (next_attempt_at_utc <= now).
CREATE INDEX email_outbox_due ON email_outbox (next_attempt_at_utc) WHERE status_code = 'queued';
CREATE TRIGGER email_outbox_no_delete BEFORE DELETE ON email_outbox BEGIN SELECT RAISE(ABORT, 'no_hard_delete'); END;
