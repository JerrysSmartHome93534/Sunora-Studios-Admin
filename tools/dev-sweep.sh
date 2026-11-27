#!/usr/bin/env bash
# Supervisor sweep: find dev servers for THIS repo that outlived their purpose.
#  1. Any wrangler/workerd/dev-access/vite process whose command line points into this repo and that is NOT inside
#     a tpl-*.scope (i.e. started without tools/dev-up.sh) and older than MAX_AGE -> stopped.
#  2. tpl-*.scope units are listed with their age (systemd's RuntimeMaxSec already stops them on time).
# Only this repo's processes, only the current user's. Usage: tools/dev-sweep.sh [--dry-run] [--max-age SECONDS]
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dry=0; max_age=2700
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1; shift ;;
    --max-age) max_age="$2"; shift 2 ;;
    *) echo "unknown arg $1" >&2; exit 2 ;;
  esac
done

# A dev server is a node or workerd executable running code from this repo; shells, grep and this script never match.
is_server() {
  local pid="$1" args="$2" exe cwd
  exe="$(readlink "/proc/$pid/exe" 2>/dev/null || true)"
  [[ "$exe" == */node || "$exe" == */workerd ]] || return 1
  cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
  [[ "$args" == *"$REPO"* || "$cwd" == "$REPO" || "$cwd" == "$REPO"/* ]] || return 1
  [[ "$args" =~ (\.bin/wrangler|wrangler-dist|workerd\ serve|tools/dev-access\.mjs|\.bin/vite|vite/bin) ]]
}
self_tree=" $$ $PPID "

found=0
while read -r pid etimes args; do
  [[ "$self_tree" == *" $pid "* ]] && continue
  is_server "$pid" "$args" || continue
  cg="$(cat "/proc/$pid/cgroup" 2>/dev/null || true)"
  [[ "$cg" == *"/tpl-"*".scope"* ]] && continue
  [ "$etimes" -ge "$max_age" ] || continue
  found=1
  echo "stray: pid $pid age ${etimes}s ${args:0:120}"
  if [ $dry -eq 0 ]; then kill "$pid" 2>/dev/null || true; fi
done < <(ps -u "$(id -u)" -o pid=,etimes=,args=)

if [ $dry -eq 0 ] && [ $found -eq 1 ]; then
  sleep 3
  while read -r pid etimes args; do
    [[ "$self_tree" == *" $pid "* ]] && continue
    is_server "$pid" "$args" || continue
    cg="$(cat "/proc/$pid/cgroup" 2>/dev/null || true)"
    [[ "$cg" == *"/tpl-"*".scope"* ]] && continue
    [ "$etimes" -ge "$max_age" ] || continue
    echo "stray still alive, SIGKILL: $pid"; kill -9 "$pid" 2>/dev/null || true
  done < <(ps -u "$(id -u)" -o pid=,etimes=,args=)
fi

systemctl --user list-units --type=scope --plain --no-legend 'tpl-*.scope' | awk '{print "scope:", $1}'
[ $found -eq 0 ] && echo "✅ no strays (max age ${max_age}s)" || echo "swept strays (dry-run=$dry)"
