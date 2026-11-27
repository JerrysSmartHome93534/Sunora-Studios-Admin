import { describe, expect, it } from 'vitest';
import { alignPrevious, compact, dataAsOf, dayBefore, fmtAsOf, fillDays, fmtMs, isStale, meter, shortDay, sourceState, topWithOther, trend, vitalRating } from './format.ts';

describe('trend', () => {
  it('up is good when more is better', () => expect(trend(120, 100, 'up')).toEqual({ dir: 'up', tone: 'good', pct: 20, abs: 20 }));
  it('up is bad when less is better', () => expect(trend(120, 100, 'down')?.tone).toBe('bad'));
  it('down is good when less is better', () => expect(trend(5, 10, 'down')).toMatchObject({ dir: 'down', tone: 'good', pct: -50 }));
  it('neutral metrics never judge', () => expect(trend(9, 3, 'neutral')?.tone).toBe('neutral'));
  it('tiny changes are flat', () => expect(trend(1001, 1000, 'up')).toMatchObject({ dir: 'flat', tone: 'neutral' }));
  it('no change is flat', () => expect(trend(7, 7)).toMatchObject({ dir: 'flat', pct: 0 }));
  it('previous of zero has no percent but still a direction', () => expect(trend(4, 0, 'up')).toMatchObject({ dir: 'up', pct: null, tone: 'good' }));
  it('missing previous is null', () => {
    expect(trend(4, null)).toBeNull();
    expect(trend(4, undefined)).toBeNull();
    expect(trend(Number.NaN, 1)).toBeNull();
  });
});

describe('vitalRating (Google thresholds)', () => {
  it('lcp edges', () => {
    expect(vitalRating('lcp', 2500)).toBe('good');
    expect(vitalRating('lcp', 2501)).toBe('needs_work');
    expect(vitalRating('lcp', 4000)).toBe('needs_work');
    expect(vitalRating('lcp', 4001)).toBe('poor');
  });
  it('inp edges', () => {
    expect(vitalRating('inp', 200)).toBe('good');
    expect(vitalRating('inp', 500)).toBe('needs_work');
    expect(vitalRating('inp', 501)).toBe('poor');
  });
  it('cls edges', () => {
    expect(vitalRating('cls', 0.1)).toBe('good');
    expect(vitalRating('cls', 0.25)).toBe('needs_work');
    expect(vitalRating('cls', 0.26)).toBe('poor');
  });
  it('no value is no rating', () => {
    expect(vitalRating('lcp', null)).toBeNull();
    expect(vitalRating('lcp', undefined)).toBeNull();
  });
});

describe('meter', () => {
  it('percent and warn marker at 70%', () => {
    expect(meter(69, 100)).toMatchObject({ pct: 69, warn: false, over: false, fill: 69 });
    expect(meter(70, 100)).toMatchObject({ pct: 70, warn: true });
    expect(meter(7_000_000, 10_000_000).warn).toBe(true);
  });
  it('over 100% fills to 100 and flags over', () => expect(meter(150, 100)).toMatchObject({ pct: 150, over: true, fill: 100, warn: true }));
  it('zero allowance is safe', () => expect(meter(5, 0)).toMatchObject({ fraction: 0, pct: 0, warn: false }));
  it('custom warn level', () => expect(meter(50, 100, 0.5).warn).toBe(true));
});

describe('alignPrevious', () => {
  const cur = [{ date: '2026-11-10', v: 5 }, { date: '2026-11-11', v: 6 }, { date: '2026-11-12', v: 7 }];
  const prev = [{ date: '2026-11-07', v: 1 }, { date: '2026-11-08', v: 2 }, { date: '2026-11-09', v: 3 }];
  it('day i of the previous window sits under day i of the current one', () => {
    const a = alignPrevious(cur, prev, (r) => r.v);
    expect(a.x).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
    expect(a.current).toEqual([5, 6, 7]);
    expect(a.previous).toEqual([1, 2, 3]);
    expect(a.previousDates[0]).toBe('2026-11-07');
  });
  it('a short or missing previous window is padded with gaps (null), never zeros', () => {
    expect(alignPrevious(cur, prev.slice(0, 1), (r) => r.v).previous).toEqual([1, null, null]);
    expect(alignPrevious(cur, null, (r) => r.v).previous).toEqual([null, null, null]);
  });
  it('a day without data stays null in the current series', () => {
    const rows = [{ date: '2026-11-10', v: 5 as number | null }, { date: '2026-11-11', v: null }];
    expect(alignPrevious(rows, null, (r) => r.v).current).toEqual([5, null]);
  });
});

describe('as of', () => {
  it('prefers the real refresh time, falls back to the last data day, never invents a time', () => {
    expect(dataAsOf('2026-11-26T06:12:00.000Z', '2026-11-25')).toBe('2026-11-26T06:12:00.000Z');
    expect(dataAsOf(null, '2026-11-25')).toBe('2026-11-25');
    expect(dataAsOf(null, null)).toBeNull();
  });
  it('a date-only value shows as a date; a timestamp keeps its time', () => {
    expect(fmtAsOf('2026-11-25', 'en-US')).toBe('11/25/2026');
    expect(fmtAsOf('2026-11-26T06:12:00.000Z', 'en-US')).toMatch(/2026/);
    expect(fmtAsOf('2026-11-26T06:12:00.000Z', 'en-US')).toMatch(/:12/);
  });
});

describe('dates and fills', () => {
  it('dayBefore crosses month ends', () => expect(dayBefore('2026-03-01', 1)).toBe('2026-02-28'));
  it('fillDays gives n days oldest first with zeros for gaps', () => {
    const out = fillDays([{ date: '2026-11-25', n: 3 }], '2026-11-26', 3);
    expect(out).toEqual([{ date: '2026-11-24', n: 0 }, { date: '2026-11-25', n: 3 }, { date: '2026-11-26', n: 0 }]);
  });
  it('isStale', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    expect(isStale('2026-11-25T00:00:00Z', now, 36)).toBe(false);
    expect(isStale('2026-11-24T00:00:00Z', now, 36)).toBe(true);
    expect(isStale(null, now, 36)).toBe(false);
  });
});

describe('formatting', () => {
  it('shortDay does not shift with the time zone', () => expect(shortDay('2026-11-26', 'en')).toBe('Nov 26'));
  it('compact', () => {
    expect(compact(950)).toBe('950');
    expect(compact(12_400)).toBe('12.4k');
    expect(compact(2_500_000)).toBe('2.5M');
    expect(compact(25_000_000_000)).toBe('25B');
  });
  it('fmtMs', () => {
    expect(fmtMs(820)).toBe('820 ms');
    expect(fmtMs(2400)).toBe('2.4 s');
    expect(fmtMs(null)).toBe('—');
  });
  it('topWithOther keeps the total', () => {
    const rows = [{ label: 'a', value: 5 }, { label: 'b', value: 3 }, { label: 'c', value: 2 }, { label: 'd', value: 1 }];
    const out = topWithOther(rows, 2, 'Other');
    expect(out).toEqual([{ label: 'a', value: 5 }, { label: 'b', value: 3 }, { label: 'Other', value: 3 }]);
    expect(topWithOther(rows, 9, 'Other')).toHaveLength(4);
  });
});

describe('sourceState', () => {
  const now = new Date('2026-11-26T12:00:00Z');
  const base = { hasData: true, loading: false, error: null, configured: true, hasRows: true, lastGood: '2026-11-26T03:00:00Z', now };
  it('first load shows a skeleton', () => expect(sourceState({ ...base, hasData: false, loading: true }).state).toBe('loading'));
  it('not configured and nothing stored', () => expect(sourceState({ ...base, configured: false, hasRows: false }).state).toBe('not_configured'));
  it('not configured but rows are stored still shows the rows', () => expect(sourceState({ ...base, configured: false }).state).toBe('ok'));
  it('an unreadable source pauses with the last good time', () => expect(sourceState({ ...base, error: 'network' })).toEqual({ state: 'paused', pausedAt: '2026-11-26T03:00:00Z' }));
  it('a source that stopped refreshing pauses', () => expect(sourceState({ ...base, lastGood: '2026-11-20T00:00:00Z' })).toEqual({ state: 'paused', pausedAt: '2026-11-20T00:00:00Z' }));
  it('healthy', () => expect(sourceState(base)).toEqual({ state: 'ok', pausedAt: null }));
  it('failed first load pauses without a time', () => expect(sourceState({ ...base, hasData: false, error: 'http_500' })).toEqual({ state: 'paused', pausedAt: null }));
});
