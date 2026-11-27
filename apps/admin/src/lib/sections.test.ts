import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SECTIONS, collectionSections, collectionsForSite, groupedSections, moduleEnabled, sectionForKey, sectionForPath, visibleSections } from './sections.ts';

const msgs = (l: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../../messages/${l}.json`, import.meta.url), 'utf8'));

describe('sections registry', () => {
  it('has unique ids, routes and shortcut keys', () => {
    for (const f of ['id', 'route', 'key'] as const) expect(new Set(SECTIONS.map((s) => s[f])).size, f).toBe(SECTIONS.length);
  });

  it('every label and help key exists in both languages, and en/es have the same keys', () => {
    const en = msgs('en');
    const es = msgs('es');
    for (const s of SECTIONS) for (const k of [s.labelKey, s.helpKey]) expect([k, k in en, k in es]).toEqual([k, true, true]);
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it('shows everything when modules is missing or empty', () => {
    expect(visibleSections(undefined)).toHaveLength(SECTIONS.length);
    expect(visibleSections({})).toHaveLength(SECTIONS.length);
  });

  it('hides the sections of a module set to false, and only those', () => {
    const ids = visibleSections({ content: false, board: false }).map((s) => s.id);
    for (const gone of ['pages', 'posts', 'portfolio', 'calendar', 'snippets', 'menus', 'tags', 'redirects', 'board']) expect(ids).not.toContain(gone);
    for (const kept of ['overview', 'media', 'messages', 'sites']) expect(ids).toContain(kept);
  });

  it('treats true and non-boolean-false values as on', () => {
    expect(moduleEnabled({ inbox: true }, 'inbox')).toBe(true);
    expect(moduleEnabled({ inbox: false }, 'inbox')).toBe(false);
    expect(moduleEnabled({}, 'inbox')).toBe(true);
  });

  it('drops a group whose sections are all hidden', () => {
    const g = groupedSections({ inbox: false, contacts: false }).map((x) => x.id);
    expect(g).not.toContain('audience');
    expect(g[0]).toBe('overview');
    expect(groupedSections({ settings: false }).map((x) => x.id)).not.toContain('settings');
  });

  it('resolves paths (trailing slash ok) and shortcut keys, honouring modules', () => {
    expect(sectionForPath('/pages/')?.id).toBe('pages');
    expect(sectionForPath('/')?.id).toBe('overview');
    expect(sectionForPath('/nope')).toBeUndefined();
    expect(sectionForKey('p', {})?.id).toBe('pages');
    expect(sectionForKey('p', { content: false })).toBeUndefined();
  });

  it('one Entries section per collection, right after Pages, labelled from the config (site added when a label repeats)', () => {
    const cols = [
      { code: 'blog', label: 'Blog', site: 'main', list_style: 'feed' },
      { code: 'publications', label: 'Publications', site: 'main', list_style: 'by_year' },
      { code: 'talent_blog', label: 'Blog', site: 'talent', list_style: 'feed' },
    ];
    const content = groupedSections({}, cols).find((g) => g.id === 'content')!.items;
    expect(content.slice(0, 5).map((x) => x.label ?? x.id)).toEqual(['pages', 'Blog (main)', 'Publications', 'Blog (talent)', 'board']);
    expect(collectionSections(cols)[1]).toMatchObject({ route: '/entries/publications', icon: 'calendar-days', key: '', module: 'content', collection: 'publications' });
    expect(sectionForPath('/entries/publications/019a0000-0000-7000-8000-000000000131', cols)?.id).toBe('entries_publications');
    expect(sectionForPath('/entries/publications', cols)?.label).toBe('Publications');
    expect(visibleSections({ content: false }, cols).some((x) => x.collection)).toBe(false);
    expect(sectionForKey('', {})).toBeUndefined();
  });

  it('one site chosen: the menu lists only its collections, without the "(site)" suffix; all sites: every collection', () => {
    const cols = [
      { code: 'blog', label: 'Blog', site: 'main', list_style: 'feed' },
      { code: 'talent_blog', label: 'Blog', site: 'talent', list_style: 'feed' },
    ];
    const labels = (site: string) => groupedSections({}, collectionsForSite(cols, site)).find((g) => g.id === 'content')!.items.filter((x) => x.collection).map((x) => x.label);
    expect(labels('main')).toEqual(['Blog']);
    expect(labels('talent')).toEqual(['Blog']);
    expect(labels('')).toEqual(['Blog (main)', 'Blog (talent)']);
    expect(collectionsForSite(null, 'main')).toEqual([]);
  });

  it('analytics, visitors and budget are real: they show "not configured", never the sample banner', () => {
    for (const id of ['analytics', 'visits', 'budget']) expect([id, SECTIONS.find((x) => x.id === id)?.data]).toEqual([id, 'real']);
  });

  it('every message key a dashboard looks up by name exists in both languages', () => {
    const en = msgs('en');
    const es = msgs('es');
    for (const k of ['rating_good', 'rating_needs_work', 'rating_poor', 'health_timeout', 'health_unreachable', 'vital_lcp', 'vital_inp', 'vital_cls']) expect([k, k in en, k in es]).toEqual([k, true, true]);
  });
});
