// Pure helpers for the Entries screen (one per collection): how its list is laid out per list style, and what a
// drag in a curated list sends to the API. The theme shares the ordering rules (@tpl/core/collections).
import { feedOrder, groupByYear, splitUpcoming, splitsByEvent, curatedOrder, type ListEntry, type ListStyle } from '@tpl/core/collections';

export interface EntryGroup<T extends ListEntry> {
  /** Stable key for {#each}. */
  key: string;
  /** What heads the group: nothing, Upcoming, Past, or a year (null year = undated). */
  heading: { kind: 'none' } | { kind: 'upcoming' } | { kind: 'past' } | { kind: 'year'; year: number | null };
  entries: T[];
  /** by_year after Upcoming: the first past year group opens the "Past" section (its heading goes above the year). */
  pastStart?: boolean;
}

/**
 * The groups an Entries list shows. feed and grid: one group, newest first. curated: one group in drag order.
 * by_year: a group per year. A collection with the event date field shows Upcoming (soonest first) above the rest.
 */
export function entryGroups<T extends ListEntry>(style: ListStyle, fields: readonly string[], items: readonly T[], today: string): EntryGroup<T>[] {
  const out: EntryGroup<T>[] = [];
  let rest: readonly T[] = items;
  if (splitsByEvent(fields) && style !== 'curated') {
    const s = splitUpcoming(items, today);
    if (s.upcoming.length) out.push({ key: 'upcoming', heading: { kind: 'upcoming' }, entries: s.upcoming as T[] });
    rest = s.past as T[];
    if (style !== 'by_year') {
      if (rest.length) out.push({ key: 'past', heading: { kind: 'past' }, entries: rest as T[] });
      return out;
    }
  }
  if (style === 'by_year') {
    const afterUpcoming = out.length > 0;
    groupByYear(rest).forEach((g, i) => out.push({ key: `y${g.year ?? 'none'}`, heading: { kind: 'year', year: g.year }, entries: g.entries as T[], ...(afterUpcoming && i === 0 ? { pastStart: true } : {}) }));
    return out;
  }
  if (style === 'curated') return [{ key: 'all', heading: { kind: 'none' }, entries: curatedOrder(rest) as T[] }];
  return [{ key: 'all', heading: { kind: 'none' }, entries: feedOrder(rest) as T[] }];
}

/**
 * After a drag in a curated list: the entry that moved and the one it now sits before (null = at the end), or null
 * when the order did not change. Compares the old and new uuid orders, so it works for any single move.
 */
export function dropMove(before: readonly string[], after: readonly string[]): { uuid: string; before_uuid: string | null } | null {
  if (before.length !== after.length || before.every((u, i) => u === after[i])) return null;
  // The moved entry is the one whose removal makes both orders equal.
  for (const u of after) {
    const a = before.filter((x) => x !== u);
    const b = after.filter((x) => x !== u);
    if (a.every((x, i) => x === b[i])) {
      const i = after.indexOf(u);
      return { uuid: u, before_uuid: after[i + 1] ?? null };
    }
  }
  return null;
}

/** Today in the browser's own calendar, as YYYY-MM-DD (event dates are plain days). */
export const localToday = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
