import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { areaCount, areaIsAlert, createFor, needsYouFor, type NeedsAttention } from './nav-actions.ts';
import { GROUPS } from './sections.ts';

const msgs = (l: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../../messages/${l}.json`, import.meta.url), 'utf8'));
const attention: NeedsAttention = { new_messages: 3, drafts_awaiting_review: 2, health_failures: 1, contact_match_pending: 4, failed_purge_jobs: 5 };
const none: NeedsAttention = { new_messages: 0, drafts_awaiting_review: 0, health_failures: 0, contact_match_pending: 0, failed_purge_jobs: 0 };

describe('nav actions', () => {
  it('each area lists its own needs-you counts and links', () => {
    expect(needsYouFor('content', {}).map((x) => [x.count, x.href])).toEqual([['drafts_awaiting_review', '/pages']]);
    expect(needsYouFor('people', {}).map((x) => [x.count, x.href])).toEqual([
      ['new_messages', '/messages'],
      ['contact_match_pending', '/contacts'],
    ]);
    expect(needsYouFor('system', {}).map((x) => [x.count, x.href])).toEqual([
      ['health_failures', '/sites'],
      ['failed_purge_jobs', '/budget'],
    ]);
    expect(needsYouFor('home', {})).toHaveLength(5);
    for (const area of ['insights', 'setup', 'settings'] as const) expect(needsYouFor(area, {})).toEqual([]);
  });

  it('the badge is the sum of the area counts; zero (or not loaded yet) means no badge', () => {
    expect(areaCount('home', attention, {})).toBe(15);
    expect(areaCount('content', attention, {})).toBe(2);
    expect(areaCount('people', attention, {})).toBe(7);
    expect(areaCount('system', attention, {})).toBe(6);
    expect(areaCount('setup', attention, {})).toBe(0);
    expect(areaCount('home', none, {})).toBe(0);
    expect(areaCount('home', null, {})).toBe(0);
  });

  it('the badge is red only when a system failure count is above zero', () => {
    expect(areaIsAlert('system', attention, {})).toBe(true);
    expect(areaIsAlert('home', attention, {})).toBe(true);
    expect(areaIsAlert('people', attention, {})).toBe(false);
    expect(areaIsAlert('system', { ...attention, health_failures: 0, failed_purge_jobs: 0 }, {})).toBe(false);
    expect(areaIsAlert('system', { ...none, failed_purge_jobs: 1 }, {})).toBe(true);
    expect(areaIsAlert('system', undefined, {})).toBe(false);
  });

  it('create buttons per area open the screen with ?new=1', () => {
    expect(createFor('home', {}).map((x) => x.href)).toEqual(['/pages?new=1', '/contacts?new=1']);
    expect(createFor('content', {}).map((x) => x.href)).toEqual(['/pages?new=1']);
    expect(createFor('people', {}).map((x) => x.href)).toEqual(['/contacts?new=1']);
    expect(createFor('setup', {}).map((x) => x.href)).toEqual(['/redirects?new=1', '/forms?new=1', '/snippets?new=1']);
    expect(createFor('system', {})).toEqual([]);
  });

  it('a module switched off hides its entries, and their counts leave the badge', () => {
    expect(needsYouFor('people', { inbox: false }).map((x) => x.count)).toEqual(['contact_match_pending']);
    expect(areaCount('people', attention, { inbox: false })).toBe(4);
    expect(areaIsAlert('system', { ...none, health_failures: 2 }, { health: false })).toBe(false);
    expect(createFor('setup', { inbox: false }).map((x) => x.href)).toEqual(['/redirects?new=1', '/snippets?new=1']);
    expect(createFor('home', { content: false, contacts: false })).toEqual([]);
  });

  it('every label key exists in both languages', () => {
    const en = msgs('en');
    const es = msgs('es');
    for (const g of GROUPS) for (const x of [...needsYouFor(g.id, {}), ...createFor(g.id, {})]) expect([x.labelKey, x.labelKey in en, x.labelKey in es]).toEqual([x.labelKey, true, true]);
  });
});
