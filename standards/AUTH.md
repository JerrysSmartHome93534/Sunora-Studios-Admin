# AUTH -- who can get into the admin console

Decided: **Cloudflare Access by default; passkeys as an optional module.** Set `auth.mode` in `site.config.jsonc`.

## Mode `access` (default; proven on Armando and Neighborhood Blocks v5)
- One self-hosted Access app covers the whole admin host (`domains.admin`).
  - Identity provider: One-time PIN (email code).
  - Allow policy: `auth.allow_emails`.
  - Service Auth policy: the claude service token (`auth.service_token_name`), also used by browser tests.
- A **second** Access app covers `<admin host>/mcp` with Managed OAuth turned on (see `MCP.md`). It has its own audience tag.
- The Worker **verifies the Access JWT itself** and fails closed (Armando `workers/admin/src/access.ts`):
  - header `cf-access-jwt-assertion`, RS256, keys from `https://<team>/cdn-cgi/access/certs` cached 10 minutes;
  - checks issuer, audience (`ACCESS_AUD`, or `ACCESS_AUD_MCP` on `/mcp`), expiry, not-before with 60 s skew;
  - missing vars = every request refused, never "auth off";
  - actor = the email, or `service:<common_name>` for a service token.
- `workers_dev: false` and `preview_urls: false` on every Worker behind Access, so no hostname skips it.
- The admin app has no login screen. A 401 or redirect from `/api` means the session ended; show "Sign in again".
- Setup is one idempotent script with `--dry-run` (model: `/srv/shared/Scripts/archive/2611241840_ArmandoAdminAccess.sh`).

**Account-wide caution.** Access settings are per account, shared by every project, including the Neighborhood Blocks
admin. Add apps and policies only; never change account-level Access settings (login methods, team domain,
session defaults) from a project script. Changing them needs Jerry's go.

## Mode `passkey` (optional; proven on the flight-frame brand site, `brand_flightframe/repo/gate/`)
For a site where Access does not fit. No Access app at all.
- Enrolment: single-use invite link (72 h), then passkey sign-in; "add device" from a signed-in session.
- Session: HMAC-signed `__Secure-` HttpOnly cookie, SameSite=Lax, **7 days**; it names the passkey that signed in.
- Storage: a small D1 table set (credentials, invites). Static page loads do **zero** D1 queries: they carry no
  identity work at all.
- Revocation: every `/api/*` request (which reads D1 anyway) also checks that the session's passkey is not revoked
  (one lookup on the unique `credential_id`). Revoking a device ends its sessions on the next API call; a lookup
  error is a refusal. `/mcp` is refused in this mode before any D1 work.
- MCP in this mode needs its own OAuth 2.1 server (DORIS pattern, `MCP.md`). More code; choose `access` unless there
  is a reason.

## Roles
Default `auth.roles: false`: every signed-in person can do everything (Armando). When a site needs roles, use
Neighborhood Blocks v5's pattern: the API resolves caller -> account -> role and every handler calls
`requireRole(...)`; Access stays in front either way.

## Local development (no bypass flag, ever)
`tools/dev-access.mjs` serves a local key set and mints test JWTs; local `wrangler dev` points
`ACCESS_TEAM_DOMAIN` at it. The config schema refuses `localhost` issuers outside demo mode, so the same check runs
everywhere and nothing can switch auth off.

## Always
- Writes to `/api` or `/mcp` whose `Origin` is not one of the admin hosts get 403 (no Origin: allowed unless
  `Sec-Fetch-Site: cross-site`).
- **CSP** is generated (`tools/security/csp.mjs`) for the admin and every site, with script hashes. Header/footer
  code injection is limited to `<script src>` from origins on the site's allow-list (`site_setting`); the CSP is
  built from that list. Inline script injection is not offered. MCP can never edit settings or code injection.
- **Preview links**: random token, only its SHA-256 stored, revocable, 72 h expiry, page sent with `noindex`.
- **Rate limits** (Rate Limiting binding): forms and sign-in per IP; `/mcp` per token (`mcp.rate_limit_per_minute`).
- **Turnstile** tokens are verified on the server (`TURNSTILE_SECRET`) before any form write.
- Error bodies never include library wording; detail goes to logs only.
- The actor string goes into `modified_by` and the audit log on every write.
- Admin hosts send `X-Robots-Tag: noindex` and a robots.txt that disallows everything. Nothing public links to admin.

## Secrets (names only; values in `13_secrets/` and `wrangler secret`)
`CF_ANALYTICS_TOKEN` (Account Analytics: Read). Access service token client id + secret (JSON file).
Passkey mode adds `SESSION_SECRET`.
