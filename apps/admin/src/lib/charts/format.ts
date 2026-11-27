// Pure helpers behind the dashboards: deltas, vitals ratings, budget meters, previous-period alignment, date fills.
// No DOM, no ECharts: everything here is unit-tested (format.test.ts).

export type GoodWhen = 'up' | 'down' | 'neutral';
export interface Trend {
  dir: 'up' | 'down' | 'flat';
  /** good / bad follow `goodWhen`; neutral for flat changes and for metrics with no good direction. */
  tone: 'good' | 'bad' | 'neutral';
  /** Percent change, one decimal; null when there is nothing to compare against (previous is 0 or missing). */
  pct: number | null;
  abs: number;
}

/** Changes smaller than this (percent) read as "flat". */
export const FLAT_BELOW_PCT = 0.5;

/** Change from `previous` to `current` with its direction and whether that direction is good (e.g. failures going down is good). */
export function trend(current: number, previous: number | null | undefined, goodWhen: GoodWhen = 'up'): Trend | null {
  if (previous === null || previous === undefined || !Number.isFinite(previous) || !Number.isFinite(current)) return null;
  const abs = current - previous;
  const pct = previous === 0 ? null : Math.round((abs / Math.abs(previous)) * 1000) / 10;
  const flat = abs === 0 || (pct !== null && Math.abs(pct) < FLAT_BELOW_PCT);
  const dir: Trend['dir'] = flat ? 'flat' : abs > 0 ? 'up' : 'down';
  const tone: Trend['tone'] = dir === 'flat' || goodWhen === 'neutral' ? 'neutral' : (dir === 'up') === (goodWhen === 'up') ? 'good' : 'bad';
  return { dir, tone, pct, abs };
}

export type VitalMetric = 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb';
export type VitalRating = 'good' | 'needs_work' | 'poor';
/** Google's edges: at or under the first is good, over the second is poor. ms, except cls. */
export const VITAL_THRESHOLDS: Record<VitalMetric, readonly [number, number]> = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800] };

export const vitalRating = (metric: VitalMetric, value: number | null | undefined): VitalRating | null => {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const [good, poor] = VITAL_THRESHOLDS[metric];
  return value <= good ? 'good' : value <= poor ? 'needs_work' : 'poor';
};

export interface Meter {
  /** used / allowance, 0 when the allowance is 0. May exceed 1. */
  fraction: number;
  /** Whole percent for the label. */
  pct: number;
  /** At or over the warn marker. */
  warn: boolean;
  over: boolean;
  /** Bar fill width, capped at 100. */
  fill: number;
}
export const WARN_AT = 0.7;

export function meter(used: number, allowance: number, warnAt = WARN_AT): Meter {
  const fraction = allowance > 0 ? used / allowance : 0;
  return { fraction, pct: Math.round(fraction * 100), warn: fraction >= warnAt - 1e-9, over: fraction >= 1, fill: Math.min(100, Math.max(0, fraction * 100)) };
}

/** One day of a series. */
export interface DayPoint {
  date: string;
  views: number;
  visits: number;
}

/**
 * Line the previous period up under the current one by position: day i of the previous window is drawn at day i of the
 * current window. Pads with zeros when the previous window is short, so both series always have the same length.
 */
export function alignPrevious<T extends { date: string }>(current: T[], previous: T[] | null | undefined, pick: (row: T) => number | null): { x: string[]; current: (number | null)[]; previous: (number | null)[]; previousDates: string[] } {
  const prev = previous ?? [];
  return {
    x: current.map((r) => r.date),
    current: current.map(pick),
    previous: current.map((_, i) => (prev[i] ? pick(prev[i]) : null)),
    previousDates: current.map((_, i) => prev[i]?.date ?? ''),
  };
}

/** `YYYY-MM-DD` n days before `end` (UTC). */
export function dayBefore(end: string, n: number): string {
  const d = new Date(`${end}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** The last `n` UTC days ending at `end` with a count each (missing days are 0), oldest first. */
export function fillDays(rows: { date: string; n: number }[], end: string, n: number): { date: string; n: number }[] {
  const by = new Map(rows.map((r) => [r.date, r.n]));
  return Array.from({ length: n }, (_, i) => {
    const date = dayBefore(end, n - 1 - i);
    return { date, n: by.get(date) ?? 0 };
  });
}

/** True when `iso` is older than `hours` before `now` (or unreadable): the source has stopped refreshing. */
export function isStale(iso: string | null | undefined, now: Date, hours: number): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? now.getTime() - t > hours * 3_600_000 : false;
}

/** 12400 -> "12.4k", 2_500_000 -> "2.5M"; small numbers stay whole. */
export function compact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${trim1(n / 1e9)}B`;
  if (a >= 1e6) return `${trim1(n / 1e6)}M`;
  if (a >= 1e4) return `${trim1(n / 1e3)}k`;
  return String(Math.round(n));
}
const trim1 = (v: number): string => String(Math.round(v * 10) / 10);

/** Milliseconds as "820 ms" or "2.4 s". */
export const fmtMs = (ms: number | null | undefined): string => (ms === null || ms === undefined ? '—' : ms >= 1000 ? `${Math.round(ms / 100) / 10} s` : `${Math.round(ms)} ms`);

/** Bar rows as {label, value}: keep the top `keep`, fold the rest into one "other" row (keeps the total). */
export function topWithOther<T extends { label: string; value: number }>(rows: T[], keep: number, otherLabel: string): { label: string; value: number }[] {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, keep).map((r) => ({ label: r.label, value: r.value }));
  const rest = sorted.slice(keep).reduce((n, r) => n + r.value, 0);
  return rest > 0 ? [...head, { label: otherLabel, value: rest }] : head;
}

/** "Nov 26" for a `YYYY-MM-DD` date, in the given locale (UTC, so the day never shifts). */
export const shortDay = (iso: string, locale: string): string => (iso ? new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`)) : '');

/** "Nov 26, 2026" */
export const longDay = (iso: string, locale: string): string => (iso ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`)) : '');

/** Local date and time of an ISO timestamp. */
export const fmtDateTime = (iso: string | null | undefined, locale: string): string => (iso ? new Date(iso).toLocaleString(locale) : '—');

export type SourceState = 'loading' | 'not_configured' | 'paused' | 'ok';
/**
 * Which state a panel shows for a pulled source (KPIS.md rules): "not configured" when there is no token and nothing stored,
 * "paused" with the last good time when the source cannot be read or has stopped refreshing, a skeleton while the first answer is on its way.
 */
export function sourceState(o: { hasData: boolean; loading: boolean; error: string | null; configured: boolean; hasRows: boolean; lastGood: string | null; now: Date; staleHours?: number }): { state: SourceState; pausedAt: string | null } {
  if (!o.hasData) return o.error ? { state: 'paused', pausedAt: null } : { state: o.loading ? 'loading' : 'ok', pausedAt: null };
  if (o.error) return { state: 'paused', pausedAt: o.lastGood };
  if (!o.configured && !o.hasRows) return { state: 'not_configured', pausedAt: null };
  if (o.configured && isStale(o.lastGood, o.now, o.staleHours ?? 36)) return { state: 'paused', pausedAt: o.lastGood };
  return { state: 'ok', pausedAt: null };
}

/**
 * "As of" for imported data: the real refresh time when known, else the last day that has data (date only).
 * Never an invented end-of-day time.
 */
export function dataAsOf(refreshedAt: string | null | undefined, dataThrough: string | null | undefined): string | null {
  return refreshedAt || dataThrough || null;
}

/** An "as of" value for display: a date-only `YYYY-MM-DD` shows as a date, anything else as date and time. */
export function fmtAsOf(v: string, locale: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' });
  return new Date(v).toLocaleString(locale);
}
