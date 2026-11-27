# KPIS -- what every admin Overview shows

Every number states its source and its "as of" time. A section without real data yet shows the
"Sample data, not real" banner (Neighborhood Blocks `SampleZone`). Test data is excluded unless toggled on.
Multi-site projects show each KPI per site with an "All sites" total; single-site projects hide the switcher.

| KPI | Source | How it gets there | Module |
|---|---|---|---|
| Views, visits, vs previous period | Cloudflare Web Analytics (RUM) GraphQL `rumPageloadEventsAdaptiveGroups` | Daily cron pulls last 30 days into `analytics_daily`; low-volume paths fold into `(other)`; row caps per run/day | analytics |
| Top pages, referrer hosts (own hosts excluded) | same | same | analytics |
| Page speed p75 (LCP, INP, CLS) rated good / needs work / poor | Cloudflare Web Analytics Core Web Vitals (GraphQL) | Daily cron pulls into `visit_daily_vitals`; no beacon needed | visits |
| Device, browser, OS, country breakdowns | Web Analytics (GraphQL) | same pull | visits |
| Extra breakdowns (screen, language, per-path FCP/TTFB) | optional `web-vitals` beacon -> Analytics Engine, **sampled** (`visits.beacon_sample_rate`, default 0) | daily rollup | visits |
| New messages, signups (7 days) | D1 `messages`, `signups` | live count | inbox |
| Needs attention | D1 | unhandled messages + health failures + duplicate-contact queue + drafts waiting | overview |
| Content pipeline | D1 `board_cards` | cards per stage | board |
| Drafts and recently published | D1 `content_item` | live | content |
| Site health and version | each site's `/health` -> `{ok, version}` | 5 s timeout probe; the admin's own row is synthetic (a Worker cannot fetch its own custom domain, 522) | health |
| Releases | D1 `release` | written by the deploy script | releases |
| Data health | D1 `table_count_snapshot`, `job_run` | nightly snapshot; shows job failures and missing rollup days | data_health |
| MCP usage | D1 `mcp_tool_call` | per call | mcp_usage |
| Cloudflare usage this month vs Paid allowances (requests, CPU ms, D1 read/written, R2) | GraphQL `workersInvocationsAdaptive`, `d1AnalyticsAdaptiveGroups`, R2 metrics | cached, refreshed on demand; **warns at 70%** of any allowance (`LIMITS.md`) | budget |
| Cache | purge jobs pending/failed; cache hit ratio if available | `purge_job` + zone analytics | budget |

## Rules
- Pulls stop with "not configured" when a token or site tag is missing, never an error page.
- Show "paused" when a source is unreadable, with the last good time.
- Charts: Apache ECharts behind one Svelte wrapper (`Chart.svelte`) plus thin presets (`Spark`, `Line`, `Bars`,
  `Donut`, `Heatmap`) and a `Kpi` tile with trend arrow. Chart code is lazy-loaded (`DEPENDENCIES.md`).
  Colours come from the brand `@theme` tokens, light and dark.
- A day with no imported rows is a **gap** (null, drawn as a break; "—" in the data table), never a 0. Live D1 counts
  (messages per day) are real zeros.
- "As of" on imported data is the real refresh time (`meta` `analytics_last_refresh_utc` / `visits_last_refresh_utc`),
  else the last day that has data (date only); never an invented end-of-day time.
- Account-wide RUM history also lands in Postgres `jverse_telemetry.cloudflare_rum` via `analytics_worker`
  (04_System_Services); long-range reports read there, not D1.
