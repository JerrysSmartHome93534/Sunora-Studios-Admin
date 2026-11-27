#!/usr/bin/env bash
# [JDEV] Deploy the admin Worker and the site Worker of one project. Re-runnable.
#   --dry-run   print every gate and step with the exact commands and API calls; runs nothing, no network.
#   --preview   admin Worker + site Worker on the preview hosts only (sites[].hosts_preview); public hosts untouched.
#   --live      PUBLIC LAUNCH: site Worker on the public hosts. Needs TPL_LAUNCH_APPROVED=<today YYYY-MM-DD> (Jerry's go).
#               Hosts held by a DIFFERENT Worker are detached (only those), the previous holder is written to a rollback
#               file first; any failed check re-attaches them.
#   --rollback  re-attach hosts to the previous holders recorded by the last --live (or `wrangler rollback` if none).
# Flags: --config <site.config.jsonc> (required)  --demo  --state <file>  Pending remote migrations always stop a deploy.
# Gates (all modes except --dry-run): clean git tree, npm test green, no pending remote migrations, backup first.
# Token: CF_TOKEN_FILE (default /srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt); exported to wrangler only.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
MODE=""; CONFIG=""; DEMO=(); STATE=""
usage() { echo "usage: $0 --dry-run|--preview|--live|--rollback --config <site.config.jsonc> [--demo] [--state <file>]" >&2; exit 64; }
while (($#)); do
  case "$1" in
    --dry-run|--preview|--live|--rollback) MODE="${1#--}" ;;
    --config) CONFIG="${2:-}"; shift ;;
    --demo) DEMO=(--demo) ;;
    --state) STATE="${2:-}"; shift ;;
    *) usage ;;
  esac
  shift
done
[[ -n "$MODE" && -n "$CONFIG" && -r "$CONFIG" ]] || usage
CONFIG="$(cd "$(dirname "$CONFIG")" && pwd)/$(basename "$CONFIG")"

if [[ "$MODE" == live && "${TPL_LAUNCH_APPROVED:-}" != "$(date +%F)" ]]; then
  echo "deploy: refusing --live: set TPL_LAUNCH_APPROVED=$(date +%F) only after Jerry's explicit launch go. Use --preview." >&2; exit 65
fi

CFG="$(node "$HERE/cfg-json.mjs" --config "$CONFIG" "${DEMO[@]}")"
c() { jq -r "$1" <<<"$CFG"; }
PROJECT="$(c .project.id)"; ACC="$(c .cloudflare.account_id)"; ADMIN="$(c .domains.admin)"
W_ADMIN="$(c .resources.admin_worker)"; W_SITE="$(c .resources.site_worker)"
CONF_DIR="$(dirname "$CONFIG")"
STATE="${STATE:-$CONF_DIR/13_secrets/cf_state.json}"
SVC_FILE="$(dirname "$STATE")/access_service_token.json"
ROLLBACK_DIR="$CONF_DIR/09_backups/deploy"
API="https://api.cloudflare.com/client/v4/accounts/$ACC"
TODAY="$(date +%F)"
VERSION="$(jq -r .version "$REPO/package.json" 2>/dev/null || echo unknown)"  # root package.json: what the admin and site show
DRY=0; [[ "$MODE" == dry-run ]] && DRY=1
mapfile -t LIVE_HOSTS < <(jq -r '.sites[].host_primary' <<<"$CFG")
mapfile -t PREVIEW_HOSTS < <(jq -r '.sites[].hosts_preview[]' <<<"$CFG")
WR_STATE=(); [[ -r "$STATE" ]] && WR_STATE=(--state "$STATE")

say() { printf '%s\n' "$*"; }
# run: print the command; execute only when not a dry run
run() { if ((DRY)); then say "  would run: $*"; else say "  run: $*"; "$@"; fi; }
cf() { # METHOD PATH [BODY]; token over `curl -K -`, never on the command line
  local args=(-sS -K - -X "$1" -H 'content-type: application/json'); [[ -n "${3:-}" ]] && args+=(--data "$3")
  printf 'header = "Authorization: Bearer %s"\n' "$CF_TOKEN" | curl "${args[@]}" "$API$2"
}
health() { curl -s --max-time 10 "https://$1/health?cb=$(date +%s)" | jq -r '"\(.ok) \(.version)"' 2>/dev/null || echo fail; }

say "== deploy ${MODE} project=$PROJECT version=$VERSION $( ((DRY)) && echo '(nothing is run, no network)')"

# --- rollback -----------------------------------------------------------------------------------------------
latest_rollback() { find "$ROLLBACK_DIR" -maxdepth 1 -name 'rollback_*.json' 2>/dev/null | sort | tail -1 || true; }
reattach() { # file: [{host, service, zone_id}]
  local f="$1" row h s z
  while IFS= read -r row; do
    h="$(jq -r .host <<<"$row")"; s="$(jq -r .service <<<"$row")"; z="$(jq -r .zone_id <<<"$row")"
    say "  re-attach $h -> $s"
    cf DELETE "/workers/domains/$(cf GET "/workers/domains?hostname=$h" | jq -r '.result[0].id // empty')" >/dev/null || true
    cf PUT "/workers/domains" "$(jq -nc --arg h "$h" --arg s "$s" --arg z "$z" '{hostname: $h, service: $s, environment: "production", zone_id: $z}')" | jq -e '.success == true' >/dev/null
  done < <(jq -c '.[]' "$f")
}
if [[ "$MODE" == rollback || "$MODE" == dry-run ]]; then
  say "-- rollback plan"
  if ((DRY)); then
    say "  --live first writes $ROLLBACK_DIR/rollback_<timestamp>.json: [{host, service, zone_id}] for every public host held by a Worker other than $W_SITE."
    say "  --rollback: for each entry: GET /accounts/$ACC/workers/domains?hostname=<host>; DELETE /workers/domains/<id>; PUT /workers/domains {hostname, service: <previous holder>, environment: production, zone_id}."
    say "  no entries (hosts were free): wrangler rollback -c workers/admin/wrangler.jsonc and -c apps/site/wrangler.jsonc (previous Worker versions)."
  else
    CF_TOKEN="$(tr -d '\r\n' <"${CF_TOKEN_FILE:-/srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt}")"
    f="$(latest_rollback)"
    if [[ -n "$f" ]]; then say "  using $f"; reattach "$f"
    else
      export CLOUDFLARE_API_TOKEN="$CF_TOKEN" CLOUDFLARE_ACCOUNT_ID="$ACC"
      (cd "$REPO" && run npx wrangler rollback -c apps/site/wrangler.jsonc && run npx wrangler rollback -c workers/admin/wrangler.jsonc)
    fi
    say "OK rollback done"; exit 0
  fi
fi

# --- gates --------------------------------------------------------------------------------------------------
say "-- gates"
run node "$REPO/tools/config-apply.mjs" --config "$CONFIG" "${DEMO[@]}" "${WR_STATE[@]}"
if ((DRY)); then
  say "  gate clean git tree: git -C $REPO status --porcelain must be empty (now: $([[ -z "$(git -C "$REPO" status --porcelain)" ]] && echo clean || echo dirty))"
  say "  gate tests green: npm test (and npm run check, npm run build -w @tpl/admin-app -w @tpl/site)"
  say "  gate migrations: npx wrangler d1 migrations list DB -c workers/admin/wrangler.jsonc --remote  -> must say none pending (printed here, not run)"
else
  [[ -z "$(git -C "$REPO" status --porcelain)" ]] || { say "FAIL git tree not clean (commit regenerated wrangler files and other changes first)"; exit 1; }
  CF_TOKEN="$(tr -d '\r\n' <"${CF_TOKEN_FILE:-/srv/shared/07_Secrets/secrets/cloudflare_claude_admin_token.txt}")"
  export CLOUDFLARE_API_TOKEN="$CF_TOKEN" CLOUDFLARE_ACCOUNT_ID="$ACC"
  cd "$REPO"
  timeout 900 npm test >/dev/null || { say "FAIL tests not green"; exit 1; }
  timeout 900 npm run check >/dev/null || { say "FAIL check not clean"; exit 1; }
  timeout 900 npm run build -w @tpl/admin-app -w @tpl/site >/dev/null || { say "FAIL build"; exit 1; }
  pend="$(timeout 120 npx wrangler d1 migrations list DB -c workers/admin/wrangler.jsonc --remote 2>&1 || true)"
  grep -qi "no migrations to apply" <<<"$pend" || { say "FAIL pending remote migrations (apply them after a backup, then rerun):"; say "$pend" | tail -8; exit 1; }
  say "  gates passed"
fi

# --- backup first -------------------------------------------------------------------------------------------
say "-- backup"
if ((DRY)); then run "$HERE/backup-d1.sh" --config "$CONFIG" "${DEMO[@]}" --dry-run
else run "$HERE/backup-d1.sh" --config "$CONFIG" "${DEMO[@]}" --why "Before deploy $VERSION ($MODE)"; fi

# --- admin Worker -------------------------------------------------------------------------------------------
say "-- admin Worker $W_ADMIN on $ADMIN"
run npx wrangler deploy -c workers/admin/wrangler.jsonc

# --- site Worker --------------------------------------------------------------------------------------------
if [[ "$MODE" == preview || ( "$DRY" == 1 ) ]]; then
  say "-- site Worker $W_SITE on preview hosts: ${PREVIEW_HOSTS[*]:-(none: add sites[].hosts_preview)}"
  say "  uses apps/site/wrangler.preview.jsonc: the generated config with routes limited to the preview hosts (public hosts untouched)"
  if ((!DRY)); then
    [[ ${#PREVIEW_HOSTS[@]} -gt 0 ]] || { say "FAIL no preview hosts configured"; exit 1; }
    sed '/^\/\//d' "$REPO/apps/site/wrangler.jsonc" | jq --argjson h "$(printf '%s\n' "${PREVIEW_HOSTS[@]}" | jq -R . | jq -sc .)" '.routes = ($h | map({pattern: ., custom_domain: true}))' >"$REPO/apps/site/wrangler.preview.jsonc"
    run npx wrangler deploy -c apps/site/wrangler.preview.jsonc; rm -f "$REPO/apps/site/wrangler.preview.jsonc"
    for h in "${PREVIEW_HOSTS[@]}"; do say "  health $h: $(health "$h")"; done
  else say "  would run: npx wrangler deploy -c apps/site/wrangler.preview.jsonc"; fi
fi
if [[ "$MODE" == live || "$DRY" == 1 ]]; then
  say "-- site Worker $W_SITE on public hosts: ${LIVE_HOSTS[*]}"
  say "  detach only hosts held by a Worker other than $W_SITE: GET $API/workers/domains?hostname=<h>; if service != $W_SITE: record in rollback file, then DELETE /workers/domains/<id>"
  say "  a failed upload before any detach changes nothing; a failure after a detach re-attaches the recorded hosts (see rollback plan)"
  if ((!DRY)); then
    mkdir -p "$ROLLBACK_DIR"; RB="$ROLLBACK_DIR/rollback_$(date +%y%m%d%H%M%S).json"; echo '[]' >"$RB"
    ZONE_ID="$(jq -r '.zone_id // empty' "$STATE" 2>/dev/null || true)"
    for h in "${LIVE_HOSTS[@]}"; do
      read -r id svc < <(cf GET "/workers/domains?hostname=$h" | jq -r '(.result[0] // {}) | "\(.id // "-") \(.service // "-")"')
      if [[ "$id" != - && "$svc" != "$W_SITE" ]]; then
        jq --arg h "$h" --arg s "$svc" --arg z "$ZONE_ID" '. + [{host: $h, service: $s, zone_id: $z}]' "$RB" >"$RB.tmp" && mv "$RB.tmp" "$RB"
        cf DELETE "/workers/domains/$id" >/dev/null; say "  detached $h from $svc"
      fi
    done
    if ! (cd "$REPO" && run npx wrangler deploy -c apps/site/wrangler.jsonc); then say "FAIL site deploy"; reattach "$RB"; exit 1; fi
    ok=1; for h in "${LIVE_HOSTS[@]}"; do r="$(health "$h")"; say "  health $h: $r"; [[ "$r" == true* ]] || ok=0; done
    if ((!ok)); then say "FAIL live check; rolling back"; reattach "$RB"; exit 1; fi
  else
    say "  would run: npx wrangler deploy -c apps/site/wrangler.jsonc ; then health check https://<host>/health on each public host"
  fi
fi

# --- release ------------------------------------------------------------------------------------------------
say "-- record release"
ARGS=(--url "https://$ADMIN" --token-file "$SVC_FILE" --notes "deploy $MODE $TODAY")
if ((DRY)); then run node "$HERE/record-release.mjs" "${ARGS[@]}" --worker admin --dry-run; run node "$HERE/record-release.mjs" "${ARGS[@]}" --worker site --dry-run
else run node "$HERE/record-release.mjs" "${ARGS[@]}" --worker admin; run node "$HERE/record-release.mjs" "${ARGS[@]}" --worker site; fi
say "OK deploy $MODE complete"
