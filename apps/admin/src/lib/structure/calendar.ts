// Calendar maths: which day an instant falls on in a time zone, month and week grids, and moving an instant to another
// day while keeping its wall-clock time (daylight saving included). Days are `YYYY-MM-DD` strings; no Date leaks out of here.
import type { BoardCard, ContentSummary } from './types.ts';

export type DayKey = string;
export type WeekStart = 0 | 1;

const pad = (n: number): string => String(n).padStart(2, '0');
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year!, mo: o.month!, d: o.day!, h: o.hour! % 24, mi: o.minute!, s: o.second! };
}

/** The calendar day an ISO instant falls on in `tz`. */
export function dayKeyOf(iso: string, tz: string): DayKey {
  const p = parts(Date.parse(iso), tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

/** Wall-clock `HH:MM` of an ISO instant in `tz`. */
export function timeOf(iso: string, tz: string): string {
  const p = parts(Date.parse(iso), tz);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/** Offset of `tz` from UTC at that instant, in minutes (New York in winter: -300). */
export function offsetMinutes(ms: number, tz: string): number {
  const p = parts(ms, tz);
  return (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60000;
}

const split = (k: DayKey): [number, number, number] => {
  const [y, m, d] = k.split('-').map(Number);
  return [y!, m!, d!];
};
const fromUtc = (ms: number): DayKey => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const toUtc = (k: DayKey): number => Date.UTC(...(([y, m, d]) => [y, m - 1, d] as const)(split(k)));

export const addDays = (k: DayKey, n: number): DayKey => fromUtc(toUtc(k) + n * 86_400_000);
export const isDayKey = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;
/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (k: DayKey): number => new Date(toUtc(k)).getUTCDay();
export const monthOf = (k: DayKey): string => k.slice(0, 7);

/** The first day of the week containing `k`. */
export const weekStartOf = (k: DayKey, weekStart: WeekStart): DayKey => addDays(k, -((weekdayOf(k) - weekStart + 7) % 7));
export const weekOf = (k: DayKey, weekStart: WeekStart): DayKey[] => Array.from({ length: 7 }, (_, i) => addDays(weekStartOf(k, weekStart), i));

/** Whole weeks covering a month (month is 1-12): 4 to 6 rows of 7 days, with the neighbours' days filling the edges. */
export function monthGrid(year: number, month: number, weekStart: WeekStart): DayKey[][] {
  const first: DayKey = `${year}-${pad(month)}-01`;
  const last = fromUtc(Date.UTC(year, month, 0));
  const weeks: DayKey[][] = [];
  for (let d = weekStartOf(first, weekStart); d <= last; d = addDays(d, 7)) weeks.push(weekOf(d, weekStart));
  return weeks;
}

/** Shift a `YYYY-MM` by n months. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const t = (y! * 12 + (m! - 1)) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

/** The UTC instant at which `tz`'s clock reads `day` `hh:mm`. In a skipped hour (spring forward) it lands just after the gap. */
export function wallToUtc(day: DayKey, hh: number, mm: number, tz: string): Date {
  const [y, mo, d] = split(day);
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  const o1 = offsetMinutes(guess, tz);
  let t = guess - o1 * 60000;
  const o2 = offsetMinutes(t, tz);
  if (o2 !== o1) t = guess - o2 * 60000;
  return new Date(t);
}

/** `iso` moved to `day`, same wall-clock time in `tz`. Returns an ISO string (UTC, `Z`). */
export function moveToDay(iso: string, day: DayKey, tz: string): string {
  const [hh, mm] = timeOf(iso, tz).split(':').map(Number);
  return wallToUtc(day, hh!, mm!, tz).toISOString();
}

export type EventKind = 'publish' | 'unpublish' | 'due';
export interface CalEvent {
  /** Unique per event: `<uuid>:<kind>`. */
  id: string;
  kind: EventKind;
  at: string;
  title: string;
  /** The content item or board card this belongs to. */
  uuid: string;
  source: 'content' | 'card';
  row_version: number;
  /** Content kind (post, page ...) for content events; used to open the editor. */
  contentKind?: string;
  /** Entries: the collection code (for the editor link). */
  collection?: string | null;
  assistant?: boolean;
}

export function eventsFromContent(items: readonly ContentSummary[]): CalEvent[] {
  const out: CalEvent[] = [];
  for (const i of items) {
    const base = { uuid: i.uuid, title: i.title, source: 'content' as const, row_version: i.row_version, contentKind: i.kind, collection: i.collection ?? null, assistant: i.assistant_touched };
    if (i.publish_at) out.push({ ...base, id: `${i.uuid}:publish`, kind: 'publish', at: i.publish_at });
    if (i.unpublish_at) out.push({ ...base, id: `${i.uuid}:unpublish`, kind: 'unpublish', at: i.unpublish_at });
  }
  return out;
}
export const eventsFromCards = (cards: readonly BoardCard[]): CalEvent[] =>
  cards.filter((c) => c.due_at && c.stage !== 'cancelled').map((c) => ({ id: `${c.uuid}:due`, kind: 'due' as const, at: c.due_at!, title: c.title, uuid: c.uuid, source: 'card' as const, row_version: c.row_version }));

/** Events grouped by the day they fall on in `tz`, each day sorted by time. */
export function bucketEvents(events: readonly CalEvent[], tz: string): Map<DayKey, CalEvent[]> {
  const out = new Map<DayKey, CalEvent[]>();
  for (const e of events) {
    const k = dayKeyOf(e.at, tz);
    const list = out.get(k);
    if (list) list.push(e);
    else out.set(k, [e]);
  }
  for (const list of out.values()) list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
  return out;
}
