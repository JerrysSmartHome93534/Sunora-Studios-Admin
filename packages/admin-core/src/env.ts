/**
 * The one Worker environment. Every name below is written by tools/config-apply.mjs (bindings, vars) or set by
 * hand with `wrangler secret put` (secrets). Optional values switch their feature off when missing; none throws.
 *
 * Bindings (wrangler.jsonc): ASSETS, DB, MEDIA, VISITS, SIGNIN, MCP.
 * Vars from site.config.jsonc: VERSION (root package.json), TEMPLATE_VERSION, ACCESS_TEAM_DOMAIN, ACCESS_AUD, ACCESS_AUD_MCP, AUTH_MODE, ADMIN_HOSTS,
 *   PROJECT_NAME, MEDIA_HOST, DEMO, BUDGET_WARN_AT, BUDGET_D1_WRITES_PER_DAY, ANALYTICS_ROWS_PER_RUN, ANALYTICS_ROWS_PER_DAY,
 *   ERASE_MESSAGES, BEACON_SAMPLE_RATE, EMAIL_PROVIDER, EMAIL_FROM, AE_DATASET, MODULES, MCP_SERVER_NAME,
 *   MCP_DAILY_EDIT_CAP, MCP_LIST_MAX.
 * Vars you fill in by hand (placeholders written): CF_ACCOUNT_ID, CF_ZONE_ID.
 * Secrets (never in files): CF_API_TOKEN, CF_ANALYTICS_TOKEN, CF_PURGE_TOKEN, TURNSTILE_SECRET, SESSION_SECRET.
 * Dev only: DEV_ACCESS_PORT.
 */
export interface AdminEnv {
  ASSETS: Fetcher;
  DB: D1Database;
  MEDIA: R2Bucket;
  VISITS: AnalyticsEngineDataset;
  SIGNIN: RateLimit;
  MCP: RateLimit;
  VERSION: string;
  /** Template release this site was made from or last merged (site.config.jsonc template.version). */
  TEMPLATE_VERSION?: string;
  /** budget.cron; empty = no cron trigger (scheduled jobs off). */
  CRON_SCHEDULE?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ACCESS_AUD_MCP: string;
  /** "access" (default) or "passkey" (config auth.mode). Anything else refuses every request. */
  AUTH_MODE?: string;
  /** Comma-separated admin hosts, for the Origin check and the passkey RP id. */
  ADMIN_HOSTS?: string;
  /** Project name, shown in the passkey prompt. */
  PROJECT_NAME?: string;
  /** Var: domains.media, the R2 custom domain. GET /api/session reports it so the console builds image URLs; ignored in DEMO (media then comes through /api/media/:id/file). */
  MEDIA_HOST?: string;
  /** "1" in demo builds only: allows the local dev-access identity server. */
  DEMO?: string;
  DEV_ACCESS_PORT?: string;
  /** Secret (wrangler secret): signs passkey session cookies. Passkey mode only. */
  SESSION_SECRET?: string;

  /** Secret: API token with Account Analytics:Read, for the budget usage query. Budget shows "not configured" without it. */
  CF_API_TOKEN?: string;
  /** Secret: API token with Account Analytics:Read for the Web Analytics GraphQL and Analytics Engine SQL APIs. */
  CF_ANALYTICS_TOKEN?: string;
  /** Secret: API token with "Cache Purge" on the site zone. Without it purges stay pending (skipped in DEMO). */
  CF_PURGE_TOKEN?: string;
  /** Secret: Turnstile secret key for form verification. Missing = Turnstile fails closed. */
  TURNSTILE_SECRET?: string;
  /** Var (fill in): Cloudflare account id for the GraphQL and SQL APIs. */
  CF_ACCOUNT_ID?: string;
  /** Var (fill in): zone id of the site's domain, for cache purges. */
  CF_ZONE_ID?: string;
  /** Var: budget.warn_at_fraction (default 0.7). */
  BUDGET_WARN_AT?: string;
  /** Var: budget.d1_writes_per_day (default 50000). */
  BUDGET_D1_WRITES_PER_DAY?: string;
  /** Var: budget.analytics_rows_per_run (default 3000). */
  ANALYTICS_ROWS_PER_RUN?: string;
  /** Var: budget.analytics_rows_per_day (default 6000). */
  ANALYTICS_ROWS_PER_DAY?: string;
  /** Var: "0" turns contact erasure's message blanking off (contacts.erase_messages); default on. */
  ERASE_MESSAGES?: string;
  /** Var: visits.beacon_sample_rate, 0..1 (default 0 = beacon rollup off). */
  BEACON_SAMPLE_RATE?: string;
  /** Var: email.provider; unset or empty = write to email_outbox. */
  EMAIL_PROVIDER?: string;
  /** Var: email.from. */
  EMAIL_FROM?: string;
  /** Var: JSON of config `modules` ({"content":true,"board":false,...}). A module set to false drops its MCP tools; missing or unreadable = all on. */
  MODULES?: string;
  /** Var: mcp.server_name, shown in claude.ai connectors. */
  MCP_SERVER_NAME?: string;
  /** Var: mcp.daily_edit_cap, assistant writes per UTC day (default 50; 0 = no writes). */
  MCP_DAILY_EDIT_CAP?: string;
  /** Var: mcp.list_max, rows per MCP list (default 50, at most 200). */
  MCP_LIST_MAX?: string;
  /** Var: Analytics Engine dataset name (resources.analytics_engine_dataset); needed for the SQL API only. */
  AE_DATASET?: string;
}
