// Shared shapes for the theme components. The theme never fetches: everything a page needs (media URLs, snippets,
// forms, site name) comes in through one ThemeContext, so the same components render in the admin preview
// (client mount into a sandboxed iframe) and on the public site (server render, Phase L).
import type { Block } from '@tpl/core/blocks';
import type { CollectionInfo, ListEntry } from '@tpl/core/collections';

export type { Block, ListEntry };

/** A collection with the entries its list shows (published ones, in any order: the list sorts them). */
export interface ThemeCollection extends Pick<CollectionInfo, 'code' | 'label' | 'list_style' | 'show_dates' | 'fields' | 'path_prefix'> {
  entries: ListEntry[];
}

/** A form definition as the forms API returns it (fields only; the site posts it to its own endpoint). */
export interface ThemeForm {
  display: string;
  fields: { name: string; type: 'text' | 'email' | 'textarea' | 'select' | 'checkbox'; label_json: Record<string, string>; required?: boolean; options?: { value: string; label_json?: Record<string, string> }[] }[];
}

/** A menu entry for the site header or footer (children one level deep). */
export interface MenuLink {
  label: string;
  href: string;
  new_tab?: boolean;
  children?: MenuLink[];
}

export interface ThemeContext {
  /** Content locale of the page (labels of forms, `lang` of the article). */
  locale: string;
  siteName: string;
  /** URL of a media variant, or null when unknown (the image then shows its alt text in a placeholder box). */
  mediaUrl: (uuid: string, width: 640 | 1280 | 2400) => string | null;
  /** Alt text for a media item in this locale ('' when none). */
  mediaAlt: (uuid: string) => string;
  /** Snippet bodies by uuid (placed by reference). A missing snippet renders nothing. */
  snippets: Record<string, Block[]>;
  forms: Record<string, ThemeForm>;
  /** Collections placed by collection_list blocks, by code. A missing one renders nothing. */
  collections: Record<string, ThemeCollection>;
  /** Today (YYYY-MM-DD) for the upcoming/past split; '' = the current date. */
  today: string;
  /** `iframe` on the site; `link` in the admin preview, whose CSP forbids third-party frames. */
  embeds: 'iframe' | 'link';
  /** Admin preview: forms do not submit, links open in a new tab. */
  preview: boolean;
  // Public site only (all optional: the admin preview leaves them out).
  /** Header and footer menus of the site and locale. */
  menus?: { header: MenuLink[]; footer: MenuLink[] };
  social?: { network: string; url: string }[];
  /** Site version, shown small in the footer when set. */
  version?: string;
  /** Translations of this page, for a language switcher. */
  alternates?: { locale: string; href: string }[];
  /** Link of the site name (the locale's home). */
  homeHref?: string;
  /** Where the search box sends visitors (omitted = no search box). */
  searchAction?: string;
  /** Where a form with this uuid posts. */
  formAction?: (formUuid: string) => string;
  /** Turnstile site key when the page's forms use the widget. */
  turnstileSiteKey?: string;
  /** Result of a no-JS form post (`?sent=1`, `?error=1`). */
  formResult?: 'sent' | 'error' | '';
  /** A banner line above the page (e.g. "Preview: not published"). */
  banner?: string;
}

/** What a page layout renders: the item's editable data (live or draft). */
export interface ThemeItem {
  kind: string;
  title: string;
  summary: string;
  path: string;
  fields: Record<string, unknown>;
  blocks: Block[];
  published_at?: string | null;
}

/** An empty context, for tests and for callers that only override a few keys. */
export const emptyContext = (over: Partial<ThemeContext> = {}): ThemeContext => ({
  locale: 'en',
  siteName: '',
  mediaUrl: () => null,
  mediaAlt: () => '',
  snippets: {},
  forms: {},
  collections: {},
  today: '',
  embeds: 'iframe',
  preview: false,
  ...over,
});

/** Provider embed URL for an allow-listed page URL (YouTube and Vimeo get their player URL; others pass through). */
export function embedSrc(provider: string, url: string): string {
  try {
    const u = new URL(url);
    if (provider === 'youtube') {
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : (u.searchParams.get('v') ?? u.pathname.split('/').pop() ?? '');
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
    }
    if (provider === 'vimeo') return `https://player.vimeo.com/video/${encodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '')}`;
    return url;
  } catch {
    return '';
  }
}

/** A grey box with the alt text, used when an image has no URL (admin preview without a media host). */
export function placeholderImage(text: string): string {
  const t = text.replace(/[<>&"]/g, '').slice(0, 60);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#e5e7eb"/><text x="320" y="185" font-family="sans-serif" font-size="20" fill="#374151" text-anchor="middle">${t}</text></svg>`)}`;
}
