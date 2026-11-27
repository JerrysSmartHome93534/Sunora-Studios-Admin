// Response shapes of the read APIs the dashboards use (packages/admin-core/src/modules/{ops,audience}).
import type { VitalMetric, VitalRating } from './charts/format.ts';

/** One day; views/visits are null when the day has no data yet (a gap, not a zero). */
export interface DayRow {
  date: string;
  views: number | null;
  visits: number | null;
}
export interface AnalyticsReport {
  ok: true;
  configured: boolean;
  range: 7 | 30 | 90;
  from: string;
  to: string;
  totals: { views: number; visits: number };
  prev_totals: { views: number; visits: number };
  by_site: { site: string; views: number; visits: number; prev_visits: number }[];
  daily: DayRow[];
  /** The previous period, day by day, aligned to `daily` by position. */
  prev_daily: DayRow[];
  sources: { referer_host: string; visits: number; share: number }[];
  top_pages: { site: string; path: string; views: number; visits: number }[];
  refreshed_at: string | null;
  data_through: string | null;
}
export interface VisitorsReport {
  ok: true;
  configured: boolean;
  range: number;
  from: string;
  to: string;
  views: number;
  vitals: Record<VitalMetric, { p75: number | null; rating: VitalRating | null }>;
  daily: { date: string; views: number; lcp_p75_ms: number | null }[];
  dimensions: Record<string, { value: string; views: number }[]>;
  top_pages: { site_code: string; path: string; views: number; lcp_p75_ms: number | null }[];
  refreshed_at: string | null;
  data_through: string | null;
}
export interface SiteRow {
  site_code: string;
  host: string | null;
  url: string | null;
  locales: string[];
  default_locale: string | null;
  is_launched: boolean;
  synthetic: boolean;
  health: { ok: boolean; status: number | null; ms: number | null; error?: string; version?: string };
  visits_7d: number | null;
  new_messages: number | null;
  messages_7d: number | null;
  signups_7d: number | null;
}
export interface SitesReport {
  ok: true;
  sites: SiteRow[];
}
export interface ReleaseRow {
  release_key: number;
  worker_code: string;
  version_text: string;
  git_sha: string;
  deployed_by: string;
  notes: string;
  deployed_at_utc: string;
}
export interface Paged<T> {
  ok: true;
  items: T[];
  next_cursor: string | null;
}
export interface JobRunRow {
  job_run_key: number;
  job_code: string;
  status_code: string;
  rows_written: number;
  detail_text: string;
  started_at_utc: string;
  finished_at_utc: string | null;
}
export interface JobsReport extends Paged<JobRunRow> {
  registered: { job: string; when: string }[];
}
export interface AuditRow {
  audit_log_key: number;
  at_utc: string;
  actor: string;
  action_code: string;
  table_name: string | null;
  row_uuid: string | null;
  is_test: boolean;
  detail: unknown;
}
export interface DataHealth {
  ok: true;
  generated_at: string;
  tables: { table: string; row_count: number; previous: { date: string; row_count: number } | null; delta: number | null }[];
  trend: Record<string, { date: string; row_count: number }[]>;
  job_failures_7d: JobRunRow[];
  analytics_gaps: string[];
}
export interface McpStats {
  calls: number;
  errors: number;
  p50_ms: number | null;
  p95_ms: number | null;
}
export interface McpUsage {
  ok: true;
  truncated: boolean;
  totals: { last_7d: McpStats; last_30d: McpStats };
  tools: { tool: string; last_7d: McpStats; last_30d: McpStats }[];
}
export interface UsageItem {
  code: string;
  label: string;
  used: number;
  allowance: number;
  fraction: number;
  warn: boolean;
}
export interface BudgetResponse {
  ok: true;
  configured: boolean;
  message?: string;
  error?: string;
  period?: { from: string; to: string };
  cached_at?: string;
  items: UsageItem[];
  warn: boolean;
  warn_at_fraction: number;
  purge: { pending: number; failed: number };
  d1_writes_today: { used: number; limit: number; date: string };
}
