#!/usr/bin/env bash
# Stop dev servers started with tools/dev-up.sh.
# Usage: tools/dev-down.sh <owner> [service]     stop one owner's servers (or one service)
#        tools/dev-down.sh --all                 stop every tpl-* dev server
# Waits until the scope is gone and confirms; exit 1 if anything is still running.
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: tools/dev-down.sh <owner> [service] | --all" >&2; exit 2; }
if [ "$1" = "--all" ]; then pattern='tpl-*.scope'
elif [ $# -ge 2 ]; then pattern="tpl-$1-$2.scope"
else pattern="tpl-$1-*.scope"
fi
mapfile -t units < <(systemctl --user list-units --type=scope --plain --no-legend "$pattern" | awk '{print $1}')
if [ ${#units[@]} -eq 0 ]; then echo "✅ nothing running for $pattern"; exit 0; fi
systemctl --user stop "${units[@]}" || true
left=0
for u in "${units[@]}"; do
  if systemctl --user is-active --quiet "$u"; then echo "❌ still running: $u" >&2; left=1; else echo "stopped: $u"; fi
done
[ $left -eq 0 ] && echo "✅ all stopped"
exit $left
