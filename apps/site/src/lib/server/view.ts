// What the Svelte layer renders: plain, serializable data built by pages.ts. No functions, no D1 rows.
import type { Block, ListEntry, MenuLink, ThemeCollection, ThemeForm, ThemeItem } from '@tpl/theme';
import type { HeadMeta } from './seo.ts';

export interface PageView {
  kind: 'item' | 'collection' | 'search' | 'notfound';
  locale: string;
  siteName: string;
  head: HeadMeta;
  item: ThemeItem;
  chrome: {
    homeHref: string;
    menus: { header: MenuLink[]; footer: MenuLink[] };
    social: { network: string; url: string }[];
    alternates: { locale: string; href: string }[];
    /** Script URLs from the allow-listed origins, already filtered (header ones go in <head>, footer ones end the body). */
    headScripts: string[];
    footScripts: string[];
    /** Cloudflare Web Analytics site tag, when the site has one. */
    rumTag: string | null;
    /** Site version (VERSION var), shown small in the footer. */
    version: string;
    turnstileSiteKey: string;
    banner: string;
    searchAction: string;
    formResult: 'sent' | 'error' | '';
  };
  media: Record<string, { urls: Partial<Record<640 | 1280 | 2400, string>>; alt: string }>;
  snippets: Record<string, Block[]>;
  forms: Record<string, ThemeForm>;
  collections: Record<string, ThemeCollection>;
  today: string;
  /** Collection index and tag archive: paging and the feed links. */
  list?: { page: number; pages: number; prevHref: string; nextHref: string; feeds: { type: string; title: string; href: string }[]; title: string };
  search?: { q: string; hits: { uuid: string; title: string; path: string; excerpt: string }[]; searched: boolean };
}

export type { ListEntry };
