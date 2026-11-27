#!/usr/bin/env bash
# The ONLY way to start a local dev server for this repo (wrangler dev, dev-access, vite, preview servers).
# Runs the command in its own systemd user scope with a hard lifetime, so it dies on time even if the agent or
# terminal that started it is killed. Every process the command spawns lives in the same scope.
#
# Usage: tools/dev-up.sh <owner> <service> [--ttl SECONDS] -- <command...>
#   owner    who started it, e.g. j1, phase-n, jerry (a-z0-9-)
#   service  e.g. admin, site, access (a-z0-9-)
#   --ttl    hard lifetime, default 2700 (45 min), max 14400 (4 h)
# Unit name: tpl-<owner>-<service>.scope. Log: 06_build_temp/dev/<owner>-<service>.log (outside the repo).
# Stop with tools/dev-down.sh <owner> [service]. List with: systemctl --user list-units 'tpl-*'
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOGDIR="$REPO/../06_build_temp/dev"

[ $# -ge 4 ] || { echo "usage: tools/dev-up.sh <owner> <service> [--ttl SECONDS] -- <command...>" >&2; exit 2; }
owner="$1"; svc="$2"; shift 2
ttl=2700
if [ "${1:-}" = "--ttl" ]; then ttl="$2"; shift 2; fi
[ "${1:-}" = "--" ] || { echo "missing -- before the command" >&2; exit 2; }
shift
[[ "$owner" =~ ^[a-z0-9-]+$ && "$svc" =~ ^[a-z0-9-]+$ ]] || { echo "owner/service must be a-z0-9-" >&2; exit 2; }
[[ "$ttl" =~ ^[0-9]+$ ]] && [ "$ttl" -ge 60 ] && [ "$ttl" -le 14400 ] || { echo "--ttl must be 60..14400" >&2; exit 2; }

unit="tpl-${owner}-${svc}"
if systemctl --user is-active --quiet "${unit}.scope"; then
  echo "❌ ${unit}.scope is already running; stop it first: tools/dev-down.sh ${owner} ${svc}" >&2
  exit 1
fi
mkdir -p "$LOGDIR"
log="$LOGDIR/${owner}-${svc}.log"
: > "$log"

cd "$REPO"
nohup systemd-run --user --scope --collect --quiet \
  --unit="$unit" -p RuntimeMaxSec="$ttl" \
  --description="_tpl_admin dev server ($owner/$svc, ttl ${ttl}s)" \
  -- "$@" >>"$log" 2>&1 &

for _ in $(seq 1 50); do
  systemctl --user is-active --quiet "${unit}.scope" && break
  sleep 0.1
done
if systemctl --user is-active --quiet "${unit}.scope"; then
  echo "✅ ${unit}.scope up (ttl ${ttl}s, until $(date -d "+${ttl} sec" '+%H:%M')); log: $log"
else
  echo "❌ ${unit}.scope did not start; see $log" >&2
  tail -5 "$log" >&2 || true
  exit 1
fi
