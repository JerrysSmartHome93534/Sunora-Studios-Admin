import { describe, expect, it } from 'vitest';
import { dropMove, entryGroups, localToday } from './entries.ts';

const e = (title: string, fields: Record<string, unknown> = {}, published_at: string | null = null, manual_position: number | null = null) => ({ uuid: title, title, path: `/x/${title}/`, fields, published_at, manual_position });
const shape = (g: ReturnType<typeof entryGroups>) => g.map((x) => [x.heading.kind === 'year' ? x.heading.year : x.heading.kind, x.entries.map((y) => y.title)]);

describe('Entries list layout', () => {
  it('by_year groups by year, newest first', () => {
    const items = [e('a', { year: 2024 }), e('b', { year: 2025 }), e('c', { year: 2025 }), e('d')];
    expect(shape(entryGroups('by_year', ['year'], items, '2026-11-26'))).toEqual([[2025, ['b', 'c']], [2024, ['a']], [null, ['d']]]);
  });

  it('an event-dated collection puts Upcoming first; by_year groups the past by year', () => {
    const items = [e('next', { event_date: '2027-03-14' }), e('old', { event_date: '2026-05-20' }), e('older', { event_date: '2025-02-01' }), e('soon', { event_date: '2026-12-01' })];
    expect(shape(entryGroups('by_year', ['event_date'], items, '2026-11-26'))).toEqual([['upcoming', ['soon', 'next']], [2026, ['old']], [2025, ['older']]]);
    expect(shape(entryGroups('feed', ['event_date'], items, '2026-11-26'))).toEqual([['upcoming', ['soon', 'next']], ['past', ['old', 'older']]]);
    expect(shape(entryGroups('by_year', ['event_date'], [e('old', { event_date: '2026-05-20' })], '2026-11-26'))).toEqual([[2026, ['old']]]);
    // "Past" opens the year groups only when Upcoming is shown above them
    expect(entryGroups('by_year', ['event_date'], items, '2026-11-26').map((g) => g.pastStart ?? false)).toEqual([false, true, false]);
    expect(entryGroups('by_year', ['event_date'], [e('old', { event_date: '2026-05-20' })], '2026-11-26')[0]!.pastStart).toBeUndefined();
  });

  it('feed and grid are newest first; curated keeps the drag order', () => {
    const items = [e('a', {}, '2026-01-01T00:00:00Z', 2), e('b', {}, '2026-03-01T00:00:00Z', 3), e('c', {}, '2026-02-01T00:00:00Z', 1)];
    expect(shape(entryGroups('feed', [], items, '2026-11-26'))).toEqual([['none', ['b', 'c', 'a']]]);
    expect(shape(entryGroups('grid', ['cover_image'], items, '2026-11-26'))).toEqual([['none', ['b', 'c', 'a']]]);
    expect(shape(entryGroups('curated', [], items, '2026-11-26'))).toEqual([['none', ['c', 'a', 'b']]]);
  });

  it('a drag becomes one move: the entry and the one it now sits before', () => {
    expect(dropMove(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual({ uuid: 'c', before_uuid: 'a' });
    expect(dropMove(['a', 'b', 'c'], ['b', 'c', 'a'])).toEqual({ uuid: 'a', before_uuid: null });
    expect(dropMove(['a', 'b', 'c'], ['a', 'c', 'b'])).toEqual({ uuid: 'c', before_uuid: 'b' });
    expect(dropMove(['a', 'b'], ['a', 'b'])).toBeNull();
    expect(dropMove(['a', 'b'], ['a'])).toBeNull();
  });

  it('today is the local calendar day', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
