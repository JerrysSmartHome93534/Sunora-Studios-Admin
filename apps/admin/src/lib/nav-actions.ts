// What each navigation area's panel offers above its screens: "Needs you" counts and "Create" shortcuts.
// Data only; Rail, AreaPanel and the phone tab bar read it. Counts come from /api/overview needs_attention.
import { moduleEnabled, type GroupId } from './sections.ts';
import type { Overview } from './stores/overview.svelte.ts';

export type NeedsAttention = Overview['needs_attention'];
type Modules = Record<string, boolean> | null | undefined;

export interface NeedsYouEntry {
  /** Message key taking `{count}`. */
  labelKey: string;
  count: keyof NeedsAttention;
  href: string;
  module: string;
  /** A system failure: turns the area badge red. */
  failure: boolean;
}

export interface CreateEntry {
  labelKey: string;
  /** Route with `?new=1`, which opens that screen's create dialog. */
  href: string;
  module: string;
}

const drafts: NeedsYouEntry = { labelKey: 'attn_drafts', count: 'drafts_awaiting_review', href: '/pages', module: 'content', failure: false };
const newMessages: NeedsYouEntry = { labelKey: 'attn_new_messages', count: 'new_messages', href: '/messages', module: 'inbox', failure: false };
const contactMatches: NeedsYouEntry = { labelKey: 'attn_contacts', count: 'contact_match_pending', href: '/contacts', module: 'contacts', failure: false };
const healthFailures: NeedsYouEntry = { labelKey: 'attn_health', count: 'health_failures', href: '/sites', module: 'health', failure: true };
const failedPurges: NeedsYouEntry = { labelKey: 'attn_failed_purges', count: 'failed_purge_jobs', href: '/budget', module: 'budget', failure: true };

const NEEDS_YOU: Partial<Record<GroupId, NeedsYouEntry[]>> = {
  home: [newMessages, drafts, healthFailures, contactMatches, failedPurges],
  content: [drafts],
  people: [newMessages, contactMatches],
  system: [healthFailures, failedPurges],
};

const newPage: CreateEntry = { labelKey: 'nav_new_page', href: '/pages?new=1', module: 'content' };
const newContact: CreateEntry = { labelKey: 'nav_new_contact', href: '/contacts?new=1', module: 'contacts' };

const CREATE: Partial<Record<GroupId, CreateEntry[]>> = {
  home: [newPage, newContact],
  content: [newPage],
  people: [newContact],
  setup: [
    { labelKey: 'nav_new_redirect', href: '/redirects?new=1', module: 'content' },
    { labelKey: 'nav_new_form', href: '/forms?new=1', module: 'inbox' },
    { labelKey: 'nav_new_snippet', href: '/snippets?new=1', module: 'content' },
  ],
};

/** The area's "Needs you" entries whose module is on (empty = the area has no such section). */
export const needsYouFor = (area: GroupId, modules: Modules): NeedsYouEntry[] => (NEEDS_YOU[area] ?? []).filter((x) => moduleEnabled(modules, x.module));

/** The area's "Create" buttons whose module is on. */
export const createFor = (area: GroupId, modules: Modules): CreateEntry[] => (CREATE[area] ?? []).filter((x) => moduleEnabled(modules, x.module));

/** The area badge number: the sum of its visible counts. */
export const areaCount = (area: GroupId, attention: NeedsAttention | null | undefined, modules: Modules): number =>
  attention ? needsYouFor(area, modules).reduce((sum, x) => sum + attention[x.count], 0) : 0;

/** The area badge is red when one of its system failure counts is above zero. */
export const areaIsAlert = (area: GroupId, attention: NeedsAttention | null | undefined, modules: Modules): boolean =>
  !!attention && needsYouFor(area, modules).some((x) => x.failure && attention[x.count] > 0);
