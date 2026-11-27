import { describe, expect, it } from 'vitest';
import { curatedOrder, entryYear, eventParts, feedOrder, groupByYear, positionBefore, splitUpcoming, type ListEntry } from '../src/collections.ts';
import { fieldsFor } from '../src/kinds.ts';

const e = (title: string, fields: Record<string, unknown> = {}, published_at: string | null = null, manual_position: number | null = null): ListEntry => ({ uuid: title, title, path: `/x/${title}/`, fields, published_at, manual_position });

describe('collection list helpers', () => {
  it('groups by year (year field, else the date), newest first, unknown years last', () => {
    const list = [e('a', { year: 2024 }), e('b', {}, '2026-01-02T00:00:00Z'), e('c', { year: 2026 }), e('d'), e('f', { event_date: '2025-05-01' })];
    expect(groupByYear(list).map((g) => [g.year, g.entries.map((x) => x.title)])).toEqual([[2026, ['b', 'c']], [2025, ['f']], [2024, ['a']], [null, ['d']]]);
    expect(entryYear(e('x', { year: '2020' }, '2021-01-01T00:00:00Z'))).toBe(2021);
  });

  it('splits upcoming (soonest first, running events included) from past (latest first)', () => {
    const list = [e('past', { event_date: '2026-01-10' }), e('later', { event_date: '2027-03-01' }), e('soon', { event_date: '2026-11-26' }), e('running', { event_date: '2026-11-20', event_end: '2026-11-28' }), e('undated'), e('older', { event_date: '2025-06-01' })];
    const s = splitUpcoming(list, '2026-11-26');
    expect(s.upcoming.map((x) => x.title)).toEqual(['running', 'soon', 'later']);
    expect(s.past.map((x) => x.title)).toEqual(['past', 'older', 'undated']);
  });

  it('event parts: Upcoming then a "Past" heading; no Upcoming means no Past heading; the limit takes upcoming first', () => {
    const list = [e('next', { event_date: '2027-03-14' }), e('old', { event_date: '2026-05-20' }), e('older', { event_date: '2025-02-01' })];
    const parts = eventParts('by_year', list, '2026-11-26', 50);
    expect(parts.map((p) => [p.key, p.heading, p.entries.map((x) => x.title)])).toEqual([['upcoming', 'upcoming', ['next']], ['past', 'past', ['old', 'older']]]);
    expect(eventParts('by_year', list.slice(1), '2026-11-26', 50).map((p) => [p.key, p.heading])).toEqual([['past', null]]);
    expect(eventParts('feed', list, '2026-11-26', 2).map((p) => p.entries.length)).toEqual([1, 1]);
  });

  it('feed is newest first; curated follows manual_position, unplaced last', () => {
    const list = [e('a', {}, '2026-01-01T00:00:00Z', 3), e('b', {}, '2026-03-01T00:00:00Z', 1), e('c', {}, '2026-02-01T00:00:00Z', null), e('d', {}, null, 2)];
    expect(feedOrder(list).map((x) => x.title)).toEqual(['b', 'c', 'a', 'd']);
    expect(curatedOrder(list).map((x) => x.title)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('a drop writes one midpoint position', () => {
    const rows = [{ uuid: 'a', manual_position: 1 }, { uuid: 'b', manual_position: 2 }, { uuid: 'c', manual_position: 3 }];
    expect(positionBefore(rows, 'a')).toBe(0);
    expect(positionBefore(rows, 'c')).toBe(2.5);
    expect(positionBefore(rows, null)).toBe(4);
    expect(positionBefore([], null)).toBe(1);
    expect(positionBefore(rows, 'zz')).toBeNull();
  });

  it('entry fields = common fields + the collection picks, in menu order', () => {
    expect(fieldsFor('entry', ['year', 'venue', 'nope']).map((f) => f.code)).toEqual(['venue', 'year']);
    expect(fieldsFor('entry').map((f) => f.code)).toEqual([]);
    expect(fieldsFor('page', ['venue']).map((f) => f.code)).toEqual(['intro', 'cover_media']);
  });
});
