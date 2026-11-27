#!/usr/bin/env bash
# The one gated deploy, run by the GitHub "deploy" workflow (manual Run workflow) and runnable on JDEV.
#   tools/deploy-ci.sh <site.config.jsonc> <state.json> [--dry-run]
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment (wrangler reads them). In order:
#   1. config-apply with the real config + Cloudflare state (refuses a DEMO config)
#   2. npm test, npm run check, build (the admin CSP is built from this config)
#   3. D1 Time Travel bookmark (printed, and to the GitHub job summary) — the restore point
#   4. remote migrations, 5. deploy admin then site Worker, 6. health checks on the real hosts (retried while a new
#   custom domain's certificate comes up), 7. one release row per Worker.
# Idempotent: re-running deploys the same build again. --dry-run prints the steps and touches nothing.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/.." && pwd)"
CONFIG="${1:?usage: deploy-ci.sh <config> <state> [--dry-run]}"; STATE="${2:?usage: deploy-ci.sh <config> <state> [--dry-run]}"
DRY=0; [[ "${3:-}" == --dry-run ]] && DRY=1
cd "$REPO"
say() { printf '%s\n' "$*"; [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && printf '%s\n\n' "$*" >>"$GITHUB_STEP_SUMMARY"; return 0; }
run() { if ((DRY)); then echo "DRY: $*"; else "$@"; fi; }

[[ -f "$CONFIG" && -f "$STATE" ]] || { echo "❌ config or state file missing" >&2; exit 2; }
CFG="$(node tools/cfg-json.mjs --config "$CONFIG")"
c() { jq -r "$1" <<<"$CFG"; }
ADMIN="$(c .domains.admin)"; D1="$(c .resources.d1)"
mapfile -t SITES < <(c '.sites[].host_primary')
VERSION="$(jq -r .version package.json)"; SHA="$(git rev-parse HEAD 2>/dev/null || echo "${GITHUB_SHA:-0000000}")"
BY="${DEPLOYED_BY:-${GITHUB_ACTOR:+github:$GITHUB_ACTOR}}"; BY="${BY:-$(whoami)}"
say "## deploy $VERSION (${SHA:0:7}) → $ADMIN + ${SITES[*]}$( ((DRY)) && echo ' — dry run')"
if ((!DRY)); then
  : "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is not set}"; : "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is not set}"
fi

# 1. Worker config from the real config + state
run node tools/config-apply.mjs --config "$CONFIG" --state "$STATE"
if ((!DRY)) && grep -q '"DEMO"' workers/admin/wrangler.jsonc apps/site/wrangler.jsonc; then
  echo "❌ generated wrangler config is a DEMO config; refusing to deploy" >&2; exit 3
fi

# 2. Tests and build
run npm test
run npm run check
run env SITE_CONFIG="$CONFIG" npm run build

# 3. Restore point
if ((DRY)); then echo "DRY: wrangler d1 time-travel info $D1"; else
  BOOKMARK="$(npx wrangler d1 time-travel info "$D1" --json 2>/dev/null | jq -r '.bookmark // empty' || true)"
  say "D1 restore point (Time Travel bookmark): \`${BOOKMARK:-unavailable}\`"
fi

# 4–5. Migrations, then the Workers
run npx wrangler d1 migrations apply DB --remote -c workers/admin/wrangler.jsonc
run npx wrangler deploy -c workers/admin/wrangler.jsonc
run npx wrangler deploy -c apps/site/wrangler.jsonc

# 6. Health on the real hosts
check() { # url
  local code
  for _ in $(seq 1 20); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$1?cb=$(date +%s)" || true)"
    [[ "$code" == 200 ]] && { say "✅ $1 → 200"; return 0; }
    sleep 6
  done
  say "❌ $1 → ${code:-no answer} after 20 tries"; return 1
}
if ((DRY)); then echo "DRY: health https://$ADMIN/public/health ${SITES[*]/%//health}"; else
  ok=1; check "https://$ADMIN/public/health" || ok=0
  for h in "${SITES[@]}"; do check "https://$h/health" || ok=0; done
  ((ok)) || { echo "❌ health checks failed; roll back with: npx wrangler rollback -c workers/admin/wrangler.jsonc (and apps/site)" >&2; exit 4; }
fi

# 7. Release rows (append-only table)
esc() { printf "%s" "$1" | sed "s/'/''/g"; }
SQL="INSERT INTO release (worker_code, version_text, git_sha, deployed_by, notes) VALUES ('admin', '$(esc "$VERSION")', '$SHA', '$(esc "$BY")', 'deploy-ci'), ('site', '$(esc "$VERSION")', '$SHA', '$(esc "$BY")', 'deploy-ci');"
run npx wrangler d1 execute DB --remote -c workers/admin/wrangler.jsonc --command "$SQL"
say "✅ deployed $VERSION (${SHA:0:7})"
