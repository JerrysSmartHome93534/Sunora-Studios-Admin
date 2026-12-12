// The one registry of console sections. The rail and area panels, routes, help drawer, shortcuts and placeholders all read it.
// Labels and help are message keys (messages/{en,es}.json), never text, so a section is translated in one place.
// Exception: one Entries section per collection (site.config.jsonc collections[], from /api/session), labelled with
// the collection's own label from the config.

export type SectionData = 'real' | 'mixed' | 'sample';
/** The seven navigation areas (rail icons). */
export type GroupId = 'home' | 'content' | 'people' | 'insights' | 'setup' | 'system' | 'settings';

export interface Section {
  id: string;
  group: GroupId;
  /** Message key of the label, e.g. `sec_pages`. */
  labelKey: string;
  /** Icon name, resolved to a component in icons.ts. */
  icon: string;
  /** Key of the config `modules` block that turns this section on; a section is hidden only when that flag is false. */
  module: string;
  route: string;
  /** Whether the numbers on the screen are real, partly real, or made up. `sample` shows the "Sample data, not real" banner. */
  data: SectionData;
  /** Message key of the help text shown in the help drawer. */
  helpKey: string;
  /** Second key of the `g <key>` go-to shortcut ('' = none). */
  key: string;
  /** Literal label (collection sections: the config label); wins over labelKey. */
  label?: string;
  /** Collection sections: the collection code. */
  collection?: string;
}

/** What the session says about a collection (enough to build its section). */
export interface SectionCollection {
  code: string;
  label: string;
  site: string;
  list_style: string;
}

export const GROUPS: readonly { id: GroupId; labelKey: string; icon: string }[] = [
  { id: 'home', labelKey: 'area_home', icon: 'layout-dashboard' },
  { id: 'content', labelKey: 'area_content', icon: 'file-text' },
  { id: 'people', labelKey: 'area_people', icon: 'users' },
  { id: 'insights', labelKey: 'area_insights', icon: 'chart-line' },
  { id: 'setup', labelKey: 'area_setup', icon: 'wrench' },
  { id: 'system', labelKey: 'area_system', icon: 'heart-pulse' },
  { id: 'settings', labelKey: 'area_settings', icon: 'settings' },
];

const s = (id: string, group: GroupId, icon: string, module: string, route: string, data: SectionData, key: string): Section => ({
  id,
  group,
  labelKey: `sec_${id}`,
  icon,
  module,
  route,
  data,
  helpKey: `help_${id}`,
  key,
});

export const SECTIONS: readonly Section[] = [
  s('overview', 'home', 'layout-dashboard', 'overview', '/', 'real', 'o'),

  s('pages', 'content', 'file-text', 'content', '/pages', 'real', 'p'),
  s('board', 'content', 'kanban', 'board', '/board', 'real', 'b'),
  s('calendar', 'content', 'calendar-days', 'content', '/calendar', 'real', 'c'),
  s('media', 'content', 'image', 'media', '/media', 'real', 'm'),
  s('snippets', 'setup', 'puzzle', 'content', '/snippets', 'real', 's'),
  s('menus', 'setup', 'menu', 'content', '/menus', 'real', 'n'),
  s('tags', 'setup', 'tags', 'content', '/tags', 'real', 'e'),
  s('redirects', 'setup', 'corner-up-right', 'content', '/redirects', 'real', 'r'),
  s('forms', 'setup', 'clipboard-list', 'inbox', '/forms', 'real', 'f'),

  s('messages', 'people', 'inbox', 'inbox', '/messages', 'real', 'i'),
  s('contacts', 'people', 'users', 'contacts', '/contacts', 'real', 'k'),
  s('organizations', 'people', 'building-2', 'crm', '/organizations', 'real', ''),
  s('bookings', 'people', 'calendar-check', 'booking', '/bookings', 'real', 'w'),

  s('analytics', 'insights', 'chart-line', 'analytics', '/analytics', 'real', 'y'),
  s('visits', 'insights', 'gauge', 'visits', '/visitors', 'real', 'v'),

  s('sites', 'system', 'heart-pulse', 'health', '/sites', 'real', 'h'),
  s('releases', 'system', 'rocket', 'releases', '/releases', 'real', 'l'),
  s('data_health', 'system', 'database', 'data_health', '/data-health', 'real', 'd'),
  s('mcp_usage', 'system', 'bot', 'mcp_usage', '/mcp-usage', 'real', 'x'),
  s('budget', 'system', 'wallet', 'budget', '/budget', 'real', 'u'),
  s('audit', 'system', 'scroll-text', 'audit', '/audit', 'real', 'a'),
  s('jobs', 'system', 'timer', 'data_health', '/jobs', 'real', 'j'),
  s('email', 'system', 'mail', 'inbox', '/email', 'real', 'q'),

  s('site_settings', 'settings', 'globe', 'settings', '/settings/site', 'real', 'z'),
  s('admin_settings', 'settings', 'settings', 'settings', '/settings/admin', 'real', 'g'),
];

/** A module is on unless its flag is explicitly false (a missing or unreadable `modules` block means everything is on). */
export const moduleEnabled = (modules: Record<string, boolean> | null | undefined, module: string): boolean => modules?.[module] !== false;

const STYLE_ICON: Record<string, string> = { feed: 'newspaper', grid: 'briefcase', by_year: 'calendar-days', curated: 'list-ordered' };

/** One Entries section per collection, under Content. A label used on two sites gets the site code after it. */
export function collectionSections(collections: readonly SectionCollection[] | null | undefined): Section[] {
  const list = collections ?? [];
  return list.map((c) => ({
    ...s(`entries_${c.code}`, 'content', STYLE_ICON[c.list_style] ?? 'newspaper', 'content', `/entries/${c.code}`, 'real', ''),
    labelKey: 'sec_entries',
    helpKey: 'help_entries',
    label: list.some((o) => o.code !== c.code && o.label === c.label) ? `${c.label} (${c.site})` : c.label,
    collection: c.code,
  }));
}

/** The collections the menu shows: only the chosen site's, or every site's when "All sites" (empty) is chosen. */
export const collectionsForSite = <C extends SectionCollection>(collections: readonly C[] | null | undefined, site: string): C[] =>
  (collections ?? []).filter((c) => !site || c.site === site);

/** The registry plus the collection sections (right after Pages). */
export function allSections(collections?: readonly SectionCollection[] | null): Section[] {
  const at = SECTIONS.findIndex((x) => x.id === 'pages') + 1;
  return [...SECTIONS.slice(0, at), ...collectionSections(collections), ...SECTIONS.slice(at)];
}

/** The sections the console shows, in registry order, for the enabled modules. */
export const visibleSections = (modules: Record<string, boolean> | null | undefined, collections?: readonly SectionCollection[] | null): Section[] =>
  allSections(collections).filter((x) => moduleEnabled(modules, x.module));

export interface Area {
  id: GroupId;
  labelKey: string;
  icon: string;
  items: Section[];
}

/** Visible sections grouped by area; areas with no visible section are dropped. */
export function groupedSections(modules: Record<string, boolean> | null | undefined, collections?: readonly SectionCollection[] | null): Area[] {
  const vis = visibleSections(modules, collections);
  return GROUPS.map((g) => ({ ...g, items: vis.filter((x) => x.group === g.id) })).filter((g) => g.items.length > 0);
}

const trim = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p) || '/';

/** The section owning a path (exact match on its route; collection sections also own their editor paths), ignoring a trailing slash. */
export function sectionForPath(pathname: string, collections?: readonly SectionCollection[] | null): Section | undefined {
  const p = trim(pathname);
  return allSections(collections).find((x) => x.route === p || (x.collection !== undefined && p.startsWith(`${x.route}/`)));
}

/** The section a `g <key>` shortcut goes to, if its module is on. */
export const sectionForKey = (key: string, modules: Record<string, boolean> | null | undefined): Section | undefined => (key ? visibleSections(modules).find((x) => x.key === key) : undefined);

/** A section's label: the literal one (collections) or its message. */
export const sectionLabel = (x: Section, t: (key: string) => string): string => x.label ?? t(x.labelKey);
