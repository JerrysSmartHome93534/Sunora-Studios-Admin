// RSS 2.0, Atom and JSON Feed for a collection, a tag or the whole site (the `feed` package builds all three).
import { Feed } from 'feed';
import { plainText, sanitizeHtml } from '@tpl/core/sanitize';
import type { Block } from '@tpl/core/blocks';

export type FeedFormat = 'rss' | 'atom' | 'json';
export const FEED_FILES: Record<string, FeedFormat> = { 'feed.xml': 'rss', 'atom.xml': 'atom', 'feed.json': 'json' };
export const FEED_TYPES: Record<FeedFormat, string> = { rss: 'application/rss+xml; charset=utf-8', atom: 'application/atom+xml; charset=utf-8', json: 'application/feed+json; charset=utf-8' };
export const FEED_NAMES: Record<FeedFormat, string> = { rss: 'feed.xml', atom: 'atom.xml', json: 'feed.json' };
export const FEED_MIME_SHORT: Record<FeedFormat, string> = { rss: 'application/rss+xml', atom: 'application/atom+xml', json: 'application/feed+json' };

export interface FeedEntry {
  uuid: string;
  title: string;
  url: string;
  summary: string;
  blocks: Block[];
  date: Date;
  updated: Date;
  authors: string[];
}

export interface FeedInput {
  title: string;
  description: string;
  /** Page the feed describes (absolute). */
  link: string;
  /** Absolute URL of this feed file. */
  self: string;
  locale: string;
  siteName: string;
  entries: FeedEntry[];
}

/** HTML body of an entry for feed readers: its rich text and headings, sanitized. */
export function feedHtml(blocks: readonly Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.type === 'rich_text') out.push(sanitizeHtml(b.html));
    else if (b.type === 'heading') out.push(`<h${b.level}>${plainText(b.text).replace(/</g, '&lt;')}</h${b.level}>`);
  }
  return out.join('\n');
}

export function renderFeed(format: FeedFormat, i: FeedInput): string {
  const latest = i.entries.reduce<Date | undefined>((m, e) => (!m || e.updated > m ? e.updated : m), undefined);
  const feed = new Feed({
    title: i.title,
    description: i.description,
    id: i.link,
    link: i.link,
    language: i.locale,
    copyright: `© ${i.siteName || new URL(i.link).hostname}`,
    updated: latest ?? new Date(0),
    feedLinks: { rss: i.self, atom: i.self, json: i.self },
    generator: 'tpl-site',
    author: { name: i.siteName || new URL(i.link).hostname },
  });
  for (const e of i.entries) {
    feed.addItem({
      title: e.title,
      id: e.url,
      link: e.url,
      description: e.summary,
      content: feedHtml(e.blocks) || undefined,
      date: e.date,
      published: e.date,
      ...(e.authors.length ? { author: e.authors.map((name) => ({ name })) } : {}),
    });
  }
  return format === 'rss' ? feed.rss2() : format === 'atom' ? feed.atom1() : feed.json1();
}
