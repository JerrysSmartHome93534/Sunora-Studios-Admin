import type { RateLimitBinding } from '@tpl/admin-core/auth/ratelimit';

/**
 * Bindings, vars and secrets of the site Worker. Bindings and vars are written by tools/config-apply.mjs; secrets are
 * set with `wrangler secret put` (local: apps/site/.dev.vars). Optional values switch their feature off, never open it.
 *   Bindings: DB, MEDIA, VISITS (Analytics Engine), FORMS and SEARCH (Rate Limiting).
 *   Vars: VERSION, TEMPLATE_VERSION, PROJECT_NAME, MEDIA_HOST, CACHE_TTL_SECONDS, NOTFOUND_SAMPLE_RATE, TURNSTILE_SITEKEY, EMAIL_PROVIDER.
 *   Secrets: TURNSTILE_SECRET, RATE_SALT.
 */
export interface SiteEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
  VISITS?: AnalyticsEngineDataset;
  FORMS?: RateLimitBinding;
  SEARCH?: RateLimitBinding;
  VERSION?: string;
  TEMPLATE_VERSION?: string;
  PROJECT_NAME?: string;
  /** Host serving R2 media (config domains.media). */
  MEDIA_HOST?: string;
  /** publish.cache_ttl_seconds: edge cache lifetime (s-maxage) of rendered pages. */
  CACHE_TTL_SECONDS?: string;
  /** 0..1 share of not-found requests written to Analytics Engine (default 0.1). */
  NOTFOUND_SAMPLE_RATE?: string;
  /** Public Turnstile site key; forms show the widget only when this and TURNSTILE_SECRET are set. */
  TURNSTILE_SITEKEY?: string;
  TURNSTILE_SECRET?: string;
  /** Salt for hashing visitor IPs into rate-limit keys. Without it forms and search are refused (fail closed). */
  RATE_SALT?: string;
  EMAIL_PROVIDER?: string;
}

export const numVar = (v: string | undefined, dflt: number, min = 0, max = Number.POSITIVE_INFINITY): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
