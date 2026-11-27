// Collections (standards/CONTENT_MODEL.md section 2): every `entry` item belongs to one per-site collection from
// site.config.jsonc `collections[]` (blog, portfolio, publications, presentations...). This file holds the fixed
// menu of extra fields, the list styles, and the pure list helpers the admin and the theme share
// (feed order, curated order, grouping by year, upcoming/past split). No zod here: config.ts imports it from Node.

export const COLLECTION_FIELDS = ['venue', 'year', 'event_name', 'event_date', 'event_end', 'location', 'external_url', 'slides_url', 'doi', 'client', 'role', 'cover_image'] as const;
export type CollectionField = (typeof COLLECTION_FIELDS)[number];

export const LIST_STYLES = ['feed', 'curated', 'by_year', 'grid'] as const;
export type ListStyle = (typeof LIST_STYLES)[number];

/** Collection code: lowercase, starts with a letter, a-z 0-9 _ (it appears in admin URLs and cache tags). */
export const COLLECTION_CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;
/** Path prefix: one or more slug segments between slashes, e.g. `/blog/` or `/work/talks/`. */
export const PATH_PREFIX_RE = /^\/[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*\/$/;

/** A collection as the API and the session return it. */
export interface CollectionInfo {
  code: string;
  uuid?: string;
  label: string;
  site: string;
  path_prefix: string;
  list_style: ListStyle;
  show_dates: boolean;
  feed: boolean;
  page_size: number;
  fields: CollectionField[];
}

/** What a list renders for one entry. Dates are ISO strings; `fields` are the entry's own fields. */
export interface ListEntry {
  uuid: string;
  title: string;
  path: string;
  summary?: string;
  published_at?: string | null;
  manual_position?: number | null;
  fields: Record<string, unknown>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const DATE = /^\d{4}-\d{2}-\d{2}/;

/** The date an entry is listed by: its event date when it has one, else its publish date ('' when neither). */
export function entryDate(e: ListEntry): string {
  const ev = str(e.fields.event_date);
  if (DATE.test(ev)) return ev.slice(0, 10);
  return DATE.test(str(e.published_at)) ? str(e.published_at).slice(0, 10) : '';
}

/** Year an entry belongs to: the `year` field, else the year of its date; null when unknown. */
export function entryYear(e: ListEntry): number | null {
  const y = e.fields.year;
  if (typeof y === 'number' && Number.isInteger(y)) return y;
  const d = entryDate(e);
  return d ? Number(d.slice(0, 4)) : null;
}

const byDateDesc = (a: ListEntry, b: ListEntry): number => entryDate(b).localeCompare(entryDate(a)) || a.title.localeCompare(b.title);

/** Newest first (feed and grid). */
export const feedOrder = (list: readonly ListEntry[]): ListEntry[] => [...list].sort(byDateDesc);

/** Manual drag order: by manual_position, entries without one last (by title). */
export function curatedOrder(list: readonly ListEntry[]): ListEntry[] {
  const pos = (e: ListEntry) => (typeof e.manual_position === 'number' ? e.manual_position : Number.POSITIVE_INFINITY);
  return [...list].sort((a, b) => pos(a) - pos(b) || a.title.localeCompare(b.title));
}

/** Grouped under year headings, newest year first; entries without a year come last under `null`. */
export function groupByYear(list: readonly ListEntry[]): { year: number | null; entries: ListEntry[] }[] {
  const groups = new Map<number | null, ListEntry[]>();
  for (const e of list) {
    const y = entryYear(e);
    groups.set(y, [...(groups.get(y) ?? []), e]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : b - a))
    .map(([year, entries]) => ({
      year,
      entries: [...entries].sort((a, b) => {
        const ya = entryYear(a) ?? 0;
        const yb = entryYear(b) ?? 0;
        return yb - ya || byDateDesc(a, b);
      }),
    }));
}

/**
 * Upcoming (event date today or later, or still running: end date today or later), soonest first; past, most recent
 * first. Entries without an event date count as past. `today` is YYYY-MM-DD.
 */
export function splitUpcoming(list: readonly ListEntry[], today: string): { upcoming: ListEntry[]; past: ListEntry[] } {
  const upcoming: ListEntry[] = [];
  const past: ListEntry[] = [];
  for (const e of list) {
    const start = str(e.fields.event_date).slice(0, 10);
    const end = str(e.fields.event_end).slice(0, 10);
    if (DATE.test(start) && (start >= today || (DATE.test(end) && end >= today))) upcoming.push(e);
    else past.push(e);
  }
  upcoming.sort((a, b) => entryDate(a).localeCompare(entryDate(b)) || a.title.localeCompare(b.title));
  past.sort(byDateDesc);
  return { upcoming, past };
}

/** Whether a collection lists upcoming and past entries separately (it uses the event date field). */
export const splitsByEvent = (fields: readonly string[]): boolean => fields.includes('event_date');

/** The order a list style shows entries in (by_year is grouped by `groupByYear` on top of this). */
export function orderFor(style: ListStyle, list: readonly ListEntry[]): ListEntry[] {
  return style === 'curated' ? curatedOrder(list) : feedOrder(list);
}

/**
 * The parts a public list shows for an event-dated collection: Upcoming (soonest first) then Past, at most `limit`
 * entries in all (upcoming first). The Past heading is shown only when Upcoming is shown above it.
 */
export function eventParts(style: ListStyle, list: readonly ListEntry[], today: string, limit: number): { key: 'upcoming' | 'past'; heading: 'upcoming' | 'past' | null; entries: ListEntry[] }[] {
  const s = splitUpcoming(list, today);
  const up = s.upcoming.slice(0, limit);
  const past = (style === 'curated' ? orderFor('curated', s.past) : s.past).slice(0, Math.max(0, limit - up.length));
  const out: { key: 'upcoming' | 'past'; heading: 'upcoming' | 'past' | null; entries: ListEntry[] }[] = [];
  if (up.length) out.push({ key: 'upcoming', heading: 'upcoming', entries: up });
  if (past.length) out.push({ key: 'past', heading: up.length ? 'past' : null, entries: past });
  return out;
}

/**
 * New manual_position for an entry dropped before `beforeUuid` (null = at the end) in `ordered` (the list in its
 * current order, the moved entry left out). One number, the midpoint of its neighbours, so a drag writes one row.
 */
export function positionBefore(ordered: readonly { uuid: string; manual_position?: number | null }[], beforeUuid: string | null): number | null {
  const at = (i: number) => ordered[i]?.manual_position ?? i + 1;
  if (beforeUuid === null) return ordered.length ? at(ordered.length - 1) + 1 : 1;
  const i = ordered.findIndex((e) => e.uuid === beforeUuid);
  if (i < 0) return null;
  return i === 0 ? at(0) - 1 : (at(i - 1) + at(i)) / 2;
}
