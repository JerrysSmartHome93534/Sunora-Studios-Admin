#!/usr/bin/env bash
# [JDEV] cf-setup: create every Cloudflare resource ONE project needs, from site.config.jsonc. Idempotent: each step
# reads the current state (GET), then creates or updates only what is missing or different.
#   --dry-run  print the ordered plan (every API method + path) and make NO network call. Needs no token.
#   --apply    do it. Refuses unless CF_SETUP_APPROVED=<today YYYY-MM-DD> is set (Jerry's go) and the token file is readable.
# Flags: --config <site.config.jsonc> (required)  --demo (accept the demo config)  --state <file> (default <config dir>/13_secrets/cf_state.json)
# Token: file CF_TOKEN_FILE (default /srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt), sent via `curl -K -`; never printed.
# Never changes account-level Access settings (standards/AUTH.md): adds apps, policies and a service token only.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE=""; CONFIG=""; DEMO=(); STATE=""
usage() { echo "usage: $0 --dry-run|--apply --config <site.config.jsonc> [--demo] [--state <file>]" >&2; exit 64; }
while (($#)); do
  case "$1" in
    --dry-run) MODE=dry ;;
    --apply) MODE=apply ;;
    --config) CONFIG="${2:-}"; shift ;;
    --demo) DEMO=(--demo) ;;
    --state) STATE="${2:-}"; shift ;;
    *) usage ;;
  esac
  shift
done
[[ -n "$MODE" && -n "$CONFIG" ]] || usage
[[ -r "$CONFIG" ]] || { echo "cf-setup: cannot read config $CONFIG" >&2; exit 66; }

TOKEN_FILE="${CF_TOKEN_FILE:-/srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt}"
TOKEN=""
if [[ "$MODE" == apply ]]; then
  if [[ "${CF_SETUP_APPROVED:-}" != "$(date +%F)" ]]; then
    echo "cf-setup: refusing --apply: set CF_SETUP_APPROVED=$(date +%F) only after Jerry's go for this run." >&2; exit 65
  fi
  [[ -r "$TOKEN_FILE" ]] || { echo "cf-setup: refusing --apply: token file not readable ($TOKEN_FILE)" >&2; exit 65; }
  TOKEN="$(tr -d '\r\n' <"$TOKEN_FILE")"
fi

CFG="$(node "$HERE/cfg-json.mjs" --config "$CONFIG" "${DEMO[@]}")"
c() { jq -r "$1" <<<"$CFG"; }
PROJECT="$(c .project.id)"; ACC="$(c .cloudflare.account_id)"; ZONE="$(c .domains.zone)"
ADMIN="$(c .domains.admin)"; MEDIA="$(c .domains.media)"
D1="$(c .resources.d1)"; R2="$(c .resources.r2_media)"; AE="$(c .resources.analytics_engine_dataset)"
W_ADMIN="$(c .resources.admin_worker)"; W_SITE="$(c .resources.site_worker)"
TOKEN_NAME="$(c .auth.service_token_name)"
MCP_ON="$(c .mcp.enabled)"; AUTH_MODE="$(c .auth.mode)"; BEACON="$(c .visits.beacon_sample_rate)"
EMAILS="$(jq -c .auth.allow_emails <<<"$CFG")"
CONF_DIR="$(cd "$(dirname "$CONFIG")" && pwd)"
STATE="${STATE:-$CONF_DIR/13_secrets/cf_state.json}"
SVC_FILE="$(dirname "$STATE")/access_service_token.json"
API="https://api.cloudflare.com/client/v4"
A="/accounts/$ACC"
N=0

# --- API layer -----------------------------------------------------------------------------------------------
# dry-run: prints the call and answers as if nothing exists yet, so the plan shows the whole create path.
api() { # METHOD PATH [JSON-BODY]
  local m="$1" p="$2" body="${3:-}"
  if [[ "$MODE" == dry ]]; then
    printf '     %-6s %s%s\n' "$m" "$p" "${body:+   $body}" >&2
    if [[ "$m" == GET ]]; then echo '{"success":true,"result":null}'; else echo '{"success":true,"result":{"id":"<new-id>","aud":"<new-aud>","site_tag":"<new-tag>","client_id":"<id>","client_secret":"<secret>"}}'; fi
    return 0
  fi
  local args=(-sS -K - -X "$m" -H 'content-type: application/json')
  [[ -n "$body" ]] && args+=(--data "$body")
  printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl "${args[@]}" "$API$p"
}
step() { N=$((N + 1)); printf '[%02d] %s\n' "$N" "$1"; }
note() { printf '     %s\n' "$1"; }
fail() { echo "cf-setup: $1" >&2; exit 1; }
ok() { jq -e '.success == true' >/dev/null <<<"$1" || fail "Cloudflare refused: $(jq -c '.errors' <<<"$1")"; }

# --- steps -----------------------------------------------------------------------------------------------------
echo "== cf-setup ${MODE^^} project=$PROJECT account=$ACC$([[ "$MODE" == dry ]] && echo ' (no network calls)')"

step "Zone id for $ZONE"
r="$(api GET "/zones?name=$ZONE")"
ZONE_ID="$(jq -r '(.result // []) | if type == "array" then (.[0].id // empty) else empty end' <<<"$r")"
if [[ -z "$ZONE_ID" ]]; then
  if [[ "$MODE" == dry ]]; then ZONE_ID="<zone-id>"; else fail "zone $ZONE not found on this account"; fi
fi

step "D1 database $D1 (one per project)"
r="$(api GET "$A/d1/database?name=$D1")"
D1_ID="$(jq -r --arg n "$D1" '(.result // []) | if type == "array" then (map(select(.name == $n)) | .[0].uuid // empty) else empty end' <<<"$r")"
if [[ -z "$D1_ID" ]]; then
  r="$(api POST "$A/d1/database" "$(jq -nc --arg n "$D1" '{name: $n}')")"; ok "$r"
  D1_ID="$(jq -r '.result.uuid // .result.id' <<<"$r")"
else note "exists: $D1_ID"; fi

step "R2 bucket $R2"
r="$(api GET "$A/r2/buckets/$R2")"
if [[ "$(jq -r '.result.name // empty' <<<"$r")" != "$R2" ]]; then r="$(api POST "$A/r2/buckets" "$(jq -nc --arg n "$R2" '{name: $n}')")"; ok "$r"; else note "exists"; fi

step "R2 custom domain $MEDIA -> $R2"
r="$(api GET "$A/r2/buckets/$R2/domains/custom")"
if ! jq -e --arg d "$MEDIA" '[.result.domains[]? | select(.domain == $d)] | length > 0' >/dev/null <<<"$r"; then
  r="$(api POST "$A/r2/buckets/$R2/domains/custom" "$(jq -nc --arg d "$MEDIA" --arg z "$ZONE_ID" '{domain: $d, zoneId: $z, enabled: true, minTLS: "1.2"}')")"; ok "$r"
else note "exists"; fi

step "Workers $W_ADMIN and $W_SITE and their custom-domain routes"
note "Workers are created by deploy.sh (wrangler deploy); routes come from wrangler.jsonc (custom_domain: true)."
note "This step only reads who holds each host now (deploy.sh detaches from a different holder, with a rollback plan):"
mapfile -t HOSTS < <(jq -r '[.domains.admin, (.domains.dev_admin // empty)] + [.sites[] | .host_primary, .hosts_preview[]] | unique | .[]' <<<"$CFG")
for h in "${HOSTS[@]}"; do api GET "$A/workers/domains?hostname=$h" >/dev/null; done
note "redirect hosts in domains.redirects: $(jq '.domains.redirects | length' <<<"$CFG") (see standards/DOMAINS.md)"

# Access: ensure an allow policy and a Service Auth policy on app $1.
ensure_policies() { # app-id
  local id="$1" pr names
  pr="$(api GET "$A/access/apps/$id/policies")"
  if jq -e '[(.result // []) | if type == "array" then .[] else empty end | select(.name == "allow people")] | length > 0' >/dev/null <<<"$pr"; then
    local cur; cur="$(jq -c '[(.result[] | select(.name == "allow people") | .include[]?.email.email)] | sort' <<<"$pr")"
    if [[ "$cur" != "$(jq -c 'sort' <<<"$EMAILS")" ]]; then
      pid="$(jq -r '.result[] | select(.name == "allow people") | .id' <<<"$pr")"
      r="$(api PUT "$A/access/apps/$id/policies/$pid" "$(jq -nc --argjson e "$EMAILS" '{name: "allow people", decision: "allow", include: ($e | map({email: {email: .}}))}')")"; ok "$r"
    else note "allow policy up to date"; fi
  else
    r="$(api POST "$A/access/apps/$id/policies" "$(jq -nc --argjson e "$EMAILS" '{name: "allow people", decision: "allow", include: ($e | map({email: {email: .}}))}')")"; ok "$r"
  fi
  names="$(jq -r '[(.result // []) | if type == "array" then .[] else empty end | .name] | join(",")' <<<"$pr")"
  if [[ "$names" != *"claude service token"* ]]; then
    r="$(api POST "$A/access/apps/$id/policies" "$(jq -nc --arg t "${SVC_ID:-<service-token-id>}" '{name: "claude service token", decision: "non_identity", include: [{service_token: {token_id: $t}}]}')")"; ok "$r"
  else note "service auth policy present"; fi
}
# Access app for host/path $2 named $1; extra JSON fields in $3. Sets APP_ID and APP_AUD.
ensure_app() { # name domain extra-json
  local pr
  pr="$(api GET "$A/access/apps")"
  APP_ID="$(jq -r --arg d "$2" '(.result // []) | if type == "array" then (map(select(.domain == $d)) | .[0].id // empty) else empty end' <<<"$pr")"
  APP_AUD="$(jq -r --arg d "$2" '(.result // []) | if type == "array" then (map(select(.domain == $d)) | .[0].aud // empty) else empty end' <<<"$pr")"
  if [[ -z "$APP_ID" ]]; then
    r="$(api POST "$A/access/apps" "$(jq -nc --arg n "$1" --arg d "$2" --arg i "$IDP" --argjson x "$3" '{name: $n, domain: $d, type: "self_hosted", session_duration: "24h", allowed_idps: [$i], auto_redirect_to_identity: true, app_launcher_visible: false} + $x')")"; ok "$r"
    APP_ID="$(jq -r '.result.id' <<<"$r")"; APP_AUD="$(jq -r '.result.aud' <<<"$r")"
  else note "exists: $APP_ID"; fi
}

if [[ "$AUTH_MODE" == access ]]; then
  step "Access: one-time-PIN identity provider id (read only; account login methods are never changed)"
  r="$(api GET "$A/access/identity_providers")"
  IDP="$(jq -r '(.result // []) | if type == "array" then (map(select(.type == "onetimepin")) | .[0].id // empty) else empty end' <<<"$r")"
  if [[ -z "$IDP" ]]; then
    if [[ "$MODE" == dry ]]; then IDP="<otp-idp-id>"; else fail "no one-time-PIN identity provider on this account (add it once in the dashboard; not done here)"; fi
  fi

  step "Access service token $TOKEN_NAME (claude + browser tests)"
  r="$(api GET "$A/access/service_tokens")"
  SVC_ID="$(jq -r --arg n "$TOKEN_NAME" '(.result // []) | if type == "array" then (map(select(.name == $n)) | .[0].id // empty) else empty end' <<<"$r")"
  if [[ -z "$SVC_ID" ]]; then
    r="$(api POST "$A/access/service_tokens" "$(jq -nc --arg n "$TOKEN_NAME" '{name: $n, duration: "8760h"}')")"; ok "$r"
    SVC_ID="$(jq -r '.result.id' <<<"$r")"
    if [[ "$MODE" == apply ]]; then
      (umask 077; mkdir -p "$(dirname "$SVC_FILE")"; jq '{result: {id: .result.id, client_id: .result.client_id, client_secret: .result.client_secret}}' <<<"$r" >"$SVC_FILE")
      note "secret shown once by Cloudflare: saved to $SVC_FILE (mode 600)"
    else note "client id + secret would be saved once to $SVC_FILE (mode 600)"; fi
  else
    note "exists: $SVC_ID"; [[ "$MODE" == dry || -s "$SVC_FILE" ]] || note "WARNING: $SVC_FILE missing; the secret cannot be read again (rotate the token in the dashboard)"
  fi

  step "Access app: admin host $ADMIN (self-hosted, OTP login, allow policy from auth.allow_emails, service auth policy)"
  ensure_app "$PROJECT admin" "$ADMIN" '{}'; AUD_ADMIN="$APP_AUD"
  ensure_policies "$APP_ID"

  if [[ "$MCP_ON" == true ]]; then
    MCP_PATH="$(c .mcp.path)"
    step "Access app: ${ADMIN}${MCP_PATH} with Managed OAuth (dynamic client registration only for https://claude.ai/api/mcp/auth_callback)"
    ensure_app "$PROJECT admin mcp" "$ADMIN$MCP_PATH" '{"oauth_configuration":{"enabled":true,"dynamic_client_registration":{"enabled":true,"allowed_uris":["https://claude.ai/api/mcp/auth_callback"],"allow_any_on_localhost":false,"allow_any_on_loopback":false}}}'
    AUD_MCP="$APP_AUD"
    ensure_policies "$APP_ID"
    note "oauth_configuration fields match the shape proven live on Armando's admin MCP app (armando_rivera/run_2611_platform/p5_mcp_research.md); GET the app after apply and compare"
  fi
else
  note "auth.mode=$AUTH_MODE: no Access apps (passkey mode, standards/AUTH.md)"
fi

step "Web Analytics site per public site (tag written back to site.config.jsonc)"
r="$(api GET "$A/rum/site_info/list?per_page=100")"
while IFS= read -r site; do
  code="$(jq -r .code <<<"$site")"; host="$(jq -r .host_primary <<<"$site")"
  tag="$(jq -r --arg h "$host" '(.result // []) | if type == "array" then (map(select(.ruleset.zone_name == $h or .host == $h)) | .[0].site_tag // empty) else empty end' <<<"$r")"
  if [[ -z "$tag" ]]; then
    rr="$(api POST "$A/rum/site_info" "$(jq -nc --arg h "$host" '{host: $h, auto_install: false}')")"; ok "$rr"
    tag="$(jq -r '.result.site_tag' <<<"$rr")"
  else note "site $code: exists"; fi
  if [[ "$MODE" == apply ]]; then node "$HERE/cfg-json.mjs" --config "$CONFIG" --set-rum "$code=$tag" >/dev/null; note "site $code: tag written to config"
  else note "would write sites[$code].rum_site_tag into $CONFIG"; fi
done < <(jq -c '.sites[]' <<<"$CFG")

step "Config only (no API call)"
note "Rate Limiting namespaces SIGNIN, MCP, FORMS, SEARCH: bindings from tools/config-apply.mjs (ids derived from project id)."
note "Analytics Engine dataset $AE: created by the first write through the VISITS binding."

step "Zone Cache Purge token (manual: this script never mints tokens)"
note "Dashboard > My Profile > API Tokens > Create: permission Zone > Cache Purge > Purge, zone resources: $ZONE only."
note "Save the value to 13_secrets/cf_purge_token (mode 600); it becomes admin secret CF_PURGE_TOKEN below."

step "State file for config-apply"
if [[ "$MODE" == apply ]]; then
  (umask 077; mkdir -p "$(dirname "$STATE")"
   jq -n --arg d "$D1_ID" --arg z "$ZONE_ID" --arg a "${AUD_ADMIN:-}" --arg m "${AUD_MCP:-}" '{d1_id: $d, zone_id: $z, aud_admin: $a, aud_mcp: $m} | with_entries(select(.value != ""))' >"$STATE")
  note "wrote $STATE (ids only, no secrets)"
  note "next: node tools/config-apply.mjs --config $CONFIG --state $STATE   then commit the regenerated wrangler files"
else
  note "would write $STATE with d1_id, zone_id, aud_admin, aud_mcp"
fi

step "Secrets to set (names only; values from 13_secrets/, via wrangler secret bulk, never on a command line)"
note "$W_ADMIN: CF_ANALYTICS_TOKEN CF_PURGE_TOKEN PREVIEW_SIGNING_KEY$([[ "$AUTH_MODE" == passkey ]] && echo ' SESSION_SECRET')"
note "$W_SITE: TURNSTILE_SECRET RATE_SALT SMOKE_TOKEN PREVIEW_SIGNING_KEY"
[[ "$BEACON" != 0 ]] && note "site var BEACON_TOKEN (visits.beacon_sample_rate=$BEACON)"
note "recipe: jq -Rn '{CF_PURGE_TOKEN: input}' < 13_secrets/cf_purge_token | npx wrangler secret bulk -c workers/admin/wrangler.jsonc   (one value per call; merge with jq for several)"

echo "== plan complete: $N steps ($MODE)"
