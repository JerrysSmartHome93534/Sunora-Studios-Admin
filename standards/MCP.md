# MCP -- the admin console's Claude connector

Every admin console exposes an MCP server so Claude (claude.ai connector or Claude Code) can read and draft.
Model: Armando `workers/admin/src/mcp.ts` (210 lines). Settings: `mcp` in `site.config.jsonc`.

## Shape
- Library: `@modelcontextprotocol/server` + `zod`, pinned exact versions.
- `POST <mcp.path>` only (anything else 405). A fresh server per request on `WebStandardStreamableHTTPServerTransport`
  with `sessionIdGenerator: undefined` and `enableJsonResponse: true`: **stateless**, no KV, no Durable Object.
- Add `/mcp` to the Worker's `run_worker_first`.
- One JSON-RPC message per request: a batch (array body) is refused (`-32600`) so every tool call passes the rate
  limit and the usage log. A browser POST whose `Origin` is not an admin host is 403 before any auth work.
- Tools call the existing `/api` handlers **in-process** (`inProcessApi()` in `packages/admin-core/src/mcp/guard.ts`). One code path, one set of rules.
  A non-2xx answer becomes a tool error, including the `row_version` hint on 409.
- Measured cost on Armando: P50 1.3 ms CPU, P99 6.7 ms.

## Login (auth.mode = access)
- Separate Access app on `<admin host>/mcp` with **Managed OAuth**. Dynamic client registration allowed only for
  `https://claude.ai/api/mcp/auth_callback`. Same people policy plus the claude service token.
- Access runs discovery, registration, PKCE S256 and tokens, then forwards a normal Access JWT, so the Worker's JWT
  check (`ACCESS_AUD_MCP`) is all the origin needs. No new secrets.
- Fallback if Managed OAuth is unavailable: `workers-oauth-provider` + a KV namespace + Access for SaaS (OIDC).
  Researched in `armando_rivera/run_2611_platform/p5_mcp_research.md`.

## Login (auth.mode = passkey)
DORIS pattern (`DORIS/01_git_repo/03_backend/api/mcp_auth.py`): OAuth 2.1, registration limited to Claude's
callback, PKCE S256, rotating refresh tokens (reuse revokes the family), only SHA-256 hashes stored,
RFC 8414 + RFC 9728 metadata.

## Standard tools
| Tool | Kind | Module |
|---|---|---|
| `search_content`, `get_content` | read | content |
| `create_draft`, `update_draft` | write | content |
| `list_media` | read | media |
| `search_contacts`, `get_contact` | read | contacts |
| `list_messages` | read | inbox |
| `get_overview` | read | overview (KPIs below) |
| `list_board`, `move_board_card` | read / write | board |

A module turned off in `modules` removes its tools.

### Reserved (not built)
Names held for the skeleton modules so sites don't invent their own. Same guards as above: no publish, no delete,
drafts only; a reply is a draft a human sends.
| Tool | Kind | Module | Design |
|---|---|---|---|
| `list_tickets`, `get_ticket` | read | helpdesk | `HELPDESK.md` |
| `create_ticket` | write | helpdesk | `HELPDESK.md` |
| `draft_reply` | write (draft only) | helpdesk | `HELPDESK.md` |
| `get_timeline` | read | crm | `CRM.md` |
| `add_note` | write | crm | `CRM.md` |
| `list_bookings` | read | booking | `BOOKING.md` |
| `create_booking` | write | booking | `BOOKING.md` |

## Guards (never optional)
- **No publish, no delete, no settings tools.** A human publishes in the admin console; site settings and code
  injection are never reachable from MCP.
- Drafts Claude creates or changes set `assistant_touched`; the admin shows an "assistant" badge and Publish
  requires viewing the diff first (prompt injection through visitor text can't reach a live page unseen).
- Per-token rate limit (`mcp.rate_limit_per_minute`, Rate Limiting binding) on top of the daily edit cap.
- Daily write cap `mcp.daily_edit_cap` (default 50), counted from log rows where `modified_by LIKE 'assistant:%'`.
  It is checked before each write, not reserved: calls running at the same moment can pass it together (bounded by
  the per-minute rate limit). It is a brake, not a quota.
- Writes are tagged `assistant:<who>`.
- Unknown field names are an error, not ignored.
- Lists capped at `mcp.list_max` (50).
- Anything a visitor wrote (messages, form fields, contact notes) is returned wrapped as `untrusted_text`.
- Short server `instructions` string; tool descriptions live in code and a test fails if a tool lacks one.

## Telemetry
Log every call to `mcp_tool_call` (tool, actor, status, duration ms, bytes, at). Arguments are not stored.
Feeds the "MCP usage" KPI. One insert per call counts against D1 writes: see `LIMITS.md`.

## Claude Code access
The same endpoint, with the Access service token sent as headers. Token in a 0600 file under `13_secrets/`,
never in an environment variable.
