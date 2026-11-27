#!/usr/bin/env bash
# [JDEV] Back up one project's D1 database table by table (NOT `wrangler d1 export`: it refuses FTS5 virtual tables such as
# search_index). Writes NDJSON per table + schema.sql + manifest.json (row counts, sha256) + WHY.txt into
# <template root>/09_backups/db/<project>/<YYYY-MM-DD_HHMM>/. Search is rebuilt after a restore: node tools/rebuild-search.mjs.
# Usage: backup-d1.sh --config <site.config.jsonc> [--demo] [--out <dir>] [--dry-run] [--local <persist-dir>] [--why "<text>"]
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$HERE/backup-d1.mjs" "$@"
