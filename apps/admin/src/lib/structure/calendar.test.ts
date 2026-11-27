import { describe, expect, it } from 'vitest';
import { addDays, addMonths, bucketEvents, dayKeyOf, eventsFromCards, eventsFromContent, isDayKey, monthGrid, moveToDay, offsetMinutes, timeOf, wallToUtc, weekOf, weekStartOf } from './calendar.ts';
import type { BoardCard, ContentSummary } from './types.ts';

const NY = 'America/New_York';

describe('which day an instant falls on', () => {
  it('depends on the zone', () => {
    const at = '2026-03-08T03:30:00Z'; // 22:30 on the 7th in New York
    expect(dayKeyOf(at, 'UTC')).toBe('2026-03-08');
    expect(dayKeyOf(at, NY)).toBe('2026-03-07');
    expect(dayKeyOf(at, 'Pacific/Auckland')).toBe('2026-03-08');
    expect(dayKeyOf('2026-06-30T23:30:00Z', 'Asia/Tokyo')).toBe('2026-07-01');
  });
  it('knows the offset on both sides of daylight saving', () => {
    expect(offsetMinutes(Date.parse('2026-03-07T12:00:00Z'), NY)).toBe(-300);
    expect(offsetMinutes(Date.parse('2026-03-09T12:00:00Z'), NY)).toBe(-240);
    expect(offsetMinutes(Date.parse('2026-01-01T00:00:00Z'), 'UTC')).toBe(0);
    expect(offsetMinutes(Date.parse('2026-01-01T00:00:00Z'), 'Asia/Kolkata')).toBe(330);
  });
  it('reads midnight as 00:00, not 24:00', () => {
    expect(timeOf('2026-03-07T05:00:00Z', NY)).toBe('00:00');
  });
});

describe('moving an instant to another day', () => {
  it('keeps the wall-clock time across the spring-forward change', () => {
    // 10:00 EST on Sat 7 March -> 10:00 EDT on Mon 9 March is 14:00Z, not 15:00Z
    expect(moveToDay('2026-03-07T15:00:00Z', '2026-03-09', NY)).toBe('2026-03-09T14:00:00.000Z');
  });
  it('keeps the wall-clock time across the fall-back change', () => {
    expect(moveToDay('2026-10-31T14:00:00Z', '2026-11-02', NY)).toBe('2026-11-02T15:00:00.000Z');
  });
  it('is a plain date change in UTC', () => {
    expect(moveToDay('2026-05-01T09:15:00Z', '2026-05-20', 'UTC')).toBe('2026-05-20T09:15:00.000Z');
  });
  it('lands after the gap when the time does not exist', () => {
    // 02:30 on 8 March 2026 does not exist in New York
    const r = wallToUtc('2026-03-08', 2, 30, NY);
    expect(dayKeyOf(r.toISOString(), NY)).toBe('2026-03-08');
    expect(['03:30', '03:00', '01:30']).toContain(timeOf(r.toISOString(), NY));
  });
  it('moves to the same day in the zone, even when UTC is on another date', () => {
    // 22:30 New York on 7 March is 03:30Z on the 8th; moving it to the 12th keeps 22:30 local
    const out = moveToDay('2026-03-08T03:30:00Z', '2026-03-12', NY);
    expect(dayKeyOf(out, NY)).toBe('2026-03-12');
    expect(timeOf(out, NY)).toBe('22:30');
  });
  it('round-trips: move away and back gives the original instant', () => {
    const at = '2026-03-07T15:00:00.000Z';
    expect(moveToDay(moveToDay(at, '2026-03-20', NY), '2026-03-07', NY)).toBe(at);
  });
});

describe('grids', () => {
  it('builds a Monday-first November 2026 (starts on a Sunday)', () => {
    const g = monthGrid(2026, 11, 1);
    expect(g[0]![0]).toBe('2026-10-26');
    expect(g[0]![6]).toBe('2026-11-01');
    expect(g).toHaveLength(6);
    expect(g.at(-1)![0]).toBe('2026-11-30');
    expect(g.at(-1)![6]).toBe('2026-12-06');
  });
  it('builds a Sunday-first one', () => {
    const g = monthGrid(2026, 11, 0);
    expect(g[0]![0]).toBe('2026-11-01');
    expect(g.at(-1)!.includes('2026-11-30')).toBe(true);
  });
  it('February 2026 fits exactly four weeks Sunday-first, five Monday-first', () => {
    expect(monthGrid(2026, 2, 0)).toHaveLength(4);
    expect(monthGrid(2026, 2, 1)).toHaveLength(5);
  });
  it('every row has seven days and days are contiguous', () => {
    const flat = monthGrid(2026, 8, 1).flat();
    for (let i = 1; i < flat.length; i++) expect(flat[i]).toBe(addDays(flat[i - 1]!, 1));
    expect(monthGrid(2026, 8, 1).every((w) => w.length === 7)).toBe(true);
  });
  it('week helpers', () => {
    expect(weekStartOf('2026-11-26', 1)).toBe('2026-11-23');
    expect(weekStartOf('2026-11-26', 0)).toBe('2026-11-22');
    expect(weekOf('2026-11-26', 1)).toHaveLength(7);
  });
  it('adds days and months across boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11', 2)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(isDayKey('2026-02-30')).toBe(false);
    expect(isDayKey('2026-02-28')).toBe(true);
  });
});

describe('bucketing events', () => {
  const content = (uuid: string, publish_at: string | null, unpublish_at: string | null): ContentSummary => ({ uuid, site: 'main', locale: 'en', kind: 'post', title: uuid, slug: uuid, path: `/${uuid}/`, status: 'draft', publish_at, unpublish_at, assistant_touched: false, row_version: 3 });
  const card = (uuid: string, due_at: string | null, stage = 'idea'): BoardCard => ({ uuid, site: null, stage, title: uuid, notes: '', platform: null, due_at, content: null, sort_order: 1, row_version: 2, modified_by: 'x' });

  it('makes one event per publish and per unpublish time, and one per card with a due date', () => {
    const ev = [...eventsFromContent([content('a', '2026-11-27T10:00:00Z', '2026-12-01T10:00:00Z'), content('b', null, null)]), ...eventsFromCards([card('c', '2026-11-27T12:00:00Z'), card('d', null), card('e', '2026-11-27T12:00:00Z', 'cancelled')])];
    expect(ev.map((e) => e.id).sort()).toEqual(['a:publish', 'a:unpublish', 'c:due']);
  });
  it('puts an event on its local day, sorted by time', () => {
    const ev = eventsFromContent([content('late', '2026-03-08T03:30:00Z', null), content('early', '2026-03-07T15:00:00Z', null)]);
    const utc = bucketEvents(ev, 'UTC');
    expect([...utc.keys()].sort()).toEqual(['2026-03-07', '2026-03-08']);
    const ny = bucketEvents(ev, NY);
    expect([...ny.keys()]).toEqual(['2026-03-07']);
    expect(ny.get('2026-03-07')!.map((e) => e.uuid)).toEqual(['early', 'late']);
  });
});
