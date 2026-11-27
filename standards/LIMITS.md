# LIMITS -- designing for Cloudflare Workers Paid

Decided: the template **assumes Workers Paid** ($5/month per account). Paid is bought only on Jerry's word; until then
every site still lives on the shared Free account (rules at the end). All allowances are **per account**: every
project shares them. Checked against Cloudflare's docs on 2026-11-26:
workers/platform/pricing, workers/platform/limits, d1/platform/limits, d1/platform/pricing, cache/how-to/purge-cache,
analytics/analytics-engine/limits, workers/runtime-apis/bindings/rate-limit (all under developers.cloudflare.com).

## Paid allowances that shape the design
| Resource | Paid (account-wide) | Design answer |
|---|---|---|
| Worker requests | 10M/month included, then $0.30 per million | Live render behind cache; static admin app + media cost no Worker requests |
| Cached responses | **Requests served from Workers Caching are billed like Worker requests** | Cache is for speed, not for cost; still keep pages cheap to render |
| Static assets | Free and unlimited | Admin SPA ships as static assets; `run_worker_first` only `/api/*`, `/mcp` |
| CPU | 30M CPU-ms/month included; up to 5 min per request (default 30 s) | Render stays well under 50 ms; heavy jobs run in cron |
| Subrequests | 10,000 per request | Analytics pulls, purge batches fine |
| Cron triggers | 1,000 per account | One cron per project, dispatching jobs by UTC hour |
| D1 databases | 100,000 included | **One D1 per project** |
| D1 size | 10 GB per database, 1 TB per account | JSON columns and soft delete are fine for years |
| D1 rows read | 25 billion/month included | Paged lists, indexes on hot paths |
| D1 rows written | 50 million/month included, then $1 per million | Autosave throttle, skip unchanged rows, row caps on pulls |
| D1 queries | 1,000 per invocation (a `batch()` counts as one); 100 bound params per statement | Batch writes; chunk big IN lists |
| D1 Time Travel | 30 days | Plus nightly table-by-table backups (`tools/backup-d1.sh`) |
| R2 | 10 GB, 1M writes, 10M reads per month free, then billed; no egress fees | `media.<domain>` custom domain with edge cache |
| Analytics Engine | 250 data points per invocation; 3 months retention | 404 log and optional vitals beacon, sampled |
| Rate Limiting binding | Period 10 s or 60 s; per-key | Forms, sign-in, `/mcp` per token |
| Cache purge | URL, hostname, **tag**, prefix, everything, on every plan; account-wide purge rate limits (token bucket) | Publish purges by cache tag; see `EDITING.md` |

## Rules
- Before any bulk D1 write: estimate rows x (1 + number of indexes). Over 1 million rows: split and schedule.
- Every scheduled writer meters its own writes in `meta` (`writes_today`, `writes_date`) and stops at its share
  (`budget.d1_writes_per_day`).
- The budget module warns at **70%** of any monthly allowance (requests, CPU ms, D1 rows read and written, R2 storage
  and operations), and the Overview shows it.
- Set a Workers spending limit on the account when Paid is bought (Cloudflare supports one).
- Purge requests share an account-wide rate limit: coalesce purges per publish (one tag list per call).

## Still on Free (until Paid is bought)
The shared Free account allows 100k Worker requests/day, 100k D1 rows written/day, 10 D1 databases (7 used on
2026-11-26) and 5 cron triggers (4 used). Run `cf-free-budget --need-d1-writes N` (exit 3 = stop) before bulk work.
Previous Free-only design rules: `superseded/FREE_TIER_v1.md`.
