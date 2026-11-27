# FREE_TIER -- running cheaply on Cloudflare Free

All projects share one Cloudflare account on Workers Free. **Limits are per account: one project's overrun blocks every
other project until 00:00 UTC.** Full reference: `~/.claude/loadout/cloudflare-free-limits.md`.

## Limits that shape the design
| Limit | Value | Design answer |
|---|---|---|
| Worker requests | 100k/day, account; `run_worker_first` paths get 429 past it | Sites and admin app are static assets (free, unlimited); media from R2 custom domain; Worker only for API, forms, beacon; browser tests check budget first |
| R2 | 10 GB storage, 1M writes, 10M reads per month, account | Edge cache on `media.<domain>`; browser-made variants keep files small |
| Builds | CI minutes (GitHub Actions) | Publishes in a short window coalesce into one build |
| D1 rows written | 100k/day, account; each index entry is an extra write | JSON columns, minimal indexes, skip unchanged rows, row caps on pulls, MCP edit cap |
| D1 rows read | 5M/day | Paged lists, no `SELECT *` scans on hot paths |
| CPU | 10 ms per request | No heavy work in requests; image variants made in the browser |
| Subrequests | 50 per request | Analytics pulls capped at 2 GraphQL calls per run |
| D1 queries | 50 per request; 100 bound params per statement | Batch, chunk |
| D1 databases | 10 per account, 500 MB each | One D1 per project |
| Cron triggers | 5 per account | **One** cron per project that dispatches jobs by UTC hour; heavy schedules run from JNODE cron |
| Email sending | needs Workers Paid | `email_outbox` table shown in admin until a provider is chosen |

## Rules
- Before any bulk write: `cf-free-budget --need-d1-writes N` (or `--need-requests N`); exit 3 = stop.
  Estimate writes as rows x (1 + number of indexes). Split large work across UTC days.
- Every scheduled writer meters its own writes in `meta` (`writes_today`, `writes_date`) and stops at its share
  (`budget.d1_writes_per_day`).
- Nightly jobs stop starting new work after their row ceiling (Neighborhood Blocks v5: 20,000 rows per run).
- Form rate limits use Workers Rate Limiting bindings, not D1 rows; prune any limit rows older than a day.
- `cf_free_watchdog.sh` on JNODE pauses writer crons at 70k writes or 85k requests.
- Workers Paid only when Free is measurably exceeded, and only on Jerry's word.
