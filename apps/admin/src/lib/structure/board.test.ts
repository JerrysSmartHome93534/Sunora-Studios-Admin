import { describe, expect, it } from 'vitest';
import { beforeUuidFor, forSite, groupByStage, isSamePlace, MAIN_STAGES, STAGE_CODES } from './board.ts';
import type { BoardCard } from './types.ts';

const card = (uuid: string, stage: string, sort_order: number): BoardCard => ({ uuid, site: null, stage, title: uuid, notes: '', platform: null, due_at: null, content: null, sort_order, row_version: 1, modified_by: 'x' });

describe('board grouping', () => {
  it('has the six working stages plus cancelled, in order', () => {
    expect(STAGE_CODES).toEqual(['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled']);
    expect(MAIN_STAGES).not.toContain('cancelled');
  });
  it('puts every card in its column ordered by sort_order, and keeps empty columns', () => {
    const g = groupByStage([card('c', 'idea', 3), card('a', 'idea', 1), card('b', 'posted', 1)]);
    expect(g.idea.map((c) => c.uuid)).toEqual(['a', 'c']);
    expect(g.posted.map((c) => c.uuid)).toEqual(['b']);
    expect(g.drafting).toEqual([]);
    expect(Object.keys(g)).toEqual([...STAGE_CODES]);
  });
  it('breaks equal sort orders by uuid so the order never flickers', () => {
    const g = groupByStage([card('b', 'idea', 1), card('a', 'idea', 1)]);
    expect(g.idea.map((c) => c.uuid)).toEqual(['a', 'b']);
  });
  it('falls back to Idea for an unknown stage', () => {
    expect(groupByStage([card('a', 'weird', 1)]).idea).toHaveLength(1);
  });
  it('does not mutate its input', () => {
    const input = [card('b', 'idea', 2), card('a', 'idea', 1)];
    groupByStage(input);
    expect(input.map((c) => c.uuid)).toEqual(['b', 'a']);
  });
});

describe('move payload', () => {
  const col = [{ uuid: 'a' }, { uuid: 'b' }, { uuid: 'c' }];
  it('names the card that follows, or null at the end', () => {
    expect(beforeUuidFor(col, 'a')).toBe('b');
    expect(beforeUuidFor(col, 'b')).toBe('c');
    expect(beforeUuidFor(col, 'c')).toBeNull();
    expect(beforeUuidFor(col, 'zzz')).toBeNull();
  });
  it('spots a drop that changed nothing', () => {
    const before = { ...Object.fromEntries(STAGE_CODES.map((c) => [c, []])), idea: col } as never;
    expect(isSamePlace(before, 'idea', col, 'b')).toBe(true);
    expect(isSamePlace(before, 'idea', [{ uuid: 'b' }, { uuid: 'a' }, { uuid: 'c' }], 'b')).toBe(false);
    expect(isSamePlace(before, 'drafting', [{ uuid: 'b' }], 'b')).toBe(false);
  });
});

describe('site filter', () => {
  const cs = [{ ...card('a', 'idea', 1), site: 'main' }, { ...card('b', 'idea', 2), site: 'talent' }, card('c', 'idea', 3)];
  it('keeps the site\'s cards and the unassigned ones', () => {
    expect(forSite(cs, 'main').map((c) => c.uuid)).toEqual(['a', 'c']);
  });
  it('keeps everything for all sites', () => {
    expect(forSite(cs, '')).toHaveLength(3);
  });
});
