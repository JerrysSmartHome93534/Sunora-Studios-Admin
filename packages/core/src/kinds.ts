// Content kinds (standards/CONTENT_MODEL.md section 2): only home, page and landing (the page tree) and entry
// (everything that piles up, split into per-site collections). Defined once in code and mirrored into
// content_kind_catalog by a migration (a test keeps the two in step). An entry's fields are the kind's common fields
// plus the extra fields its collection picks from ENTRY_FIELD_MENU.

import { z } from 'zod';
import { BLOCK_TYPES, type BlockType } from './blocks.ts';
import { COLLECTION_FIELDS, type CollectionField } from './collections.ts';
import { safeUrl, sanitizeHtml } from './sanitize.ts';

export type FieldType = 'text' | 'textarea' | 'richtext' | 'date' | 'datetime' | 'select' | 'media' | 'link' | 'boolean' | 'number';

export interface FieldSpec {
  code: string;
  type: FieldType;
  label: string;
  /** Shown under the field in the editor. */
  help: string;
  /** Needed to publish (a draft may leave it empty). */
  required?: boolean;
  options?: readonly string[];
  max?: number;
}

export interface KindSpec {
  code: string;
  display: string;
  fields: readonly FieldSpec[];
  /** Block types the body may hold. */
  blocks: readonly BlockType[];
  /** Kinds allowed as parent in the page tree; empty = top level only. */
  parents: readonly string[];
  /** Path comes from the page tree (home, page, landing); entries take their collection's path prefix instead. */
  in_tree: boolean;
  /** Appears in archive pages, feeds and search. */
  listable: boolean;
  /** May appear in menus. */
  menu: boolean;
  /** Which SEO fields the editor shows. */
  seo: { title: boolean; description: boolean; canonical: boolean; share_image: boolean; noindex: boolean };
  jsonld_type: string;
}

const SEO_ALL = { title: true, description: true, canonical: true, share_image: true, noindex: true } as const;
const cover = (help = 'The main picture. Shown at the top and used when the page is shared, unless you set a share image.'): FieldSpec => ({
  code: 'cover_media',
  type: 'media',
  label: 'Cover image',
  help,
});

export const KINDS = {
  home: {
    code: 'home',
    display: 'Home',
    fields: [
      { code: 'tagline', type: 'text', label: 'Tagline', help: 'One short line under the site name.', max: 200 },
      cover('The large picture at the top of the home page.'),
      { code: 'intro', type: 'richtext', label: 'Introduction', help: 'A few sentences that welcome visitors.' },
    ],
    blocks: BLOCK_TYPES,
    parents: [],
    in_tree: true,
    listable: false,
    menu: true,
    seo: SEO_ALL,
    jsonld_type: 'WebPage',
  },
  page: {
    code: 'page',
    display: 'Page',
    fields: [
      { code: 'intro', type: 'textarea', label: 'Introduction', help: 'A short lead-in shown above the body.', max: 1000 },
      cover('An optional picture at the top of the page.'),
    ],
    blocks: BLOCK_TYPES,
    parents: ['home', 'page', 'landing'],
    in_tree: true,
    listable: false,
    menu: true,
    seo: SEO_ALL,
    jsonld_type: 'WebPage',
  },
  landing: {
    code: 'landing',
    display: 'Landing page',
    fields: [
      cover('The hero picture.'),
      { code: 'cta_label', type: 'text', label: 'Button text', help: 'The main call to action, e.g. "Book a call".', max: 60 },
      { code: 'cta_url', type: 'link', label: 'Button link', help: 'Where the main button goes.' },
    ],
    blocks: BLOCK_TYPES,
    parents: [],
    in_tree: true,
    listable: false,
    menu: false,
    seo: SEO_ALL,
    jsonld_type: 'WebPage',
  },
  entry: {
    code: 'entry',
    display: 'Entry',
    // Common fields: none beyond title, summary, body, SEO, tags and authors. Each collection adds its own from
    // ENTRY_FIELD_MENU (site.config.jsonc collections[].fields).
    fields: [],
    blocks: BLOCK_TYPES,
    parents: [],
    in_tree: false,
    listable: true,
    menu: true,
    seo: SEO_ALL,
    jsonld_type: 'CreativeWork',
  },
} as const satisfies Record<string, KindSpec>;

export type KindCode = keyof typeof KINDS;
export const KIND_CODES = Object.keys(KINDS) as KindCode[];
export const kindSpec = (code: string): KindSpec | undefined => (Object.hasOwn(KINDS, code) ? KINDS[code as KindCode] : undefined);

/** Kinds whose paths come from the page tree. */
export const isTreeKind = (code: string): boolean => kindSpec(code)?.in_tree === true;

/** The fixed menu of extra entry fields a collection may pick (site.config.jsonc collections[].fields). */
export const ENTRY_FIELD_MENU = {
  venue: { code: 'venue', type: 'text', label: 'Venue', help: 'Where it was published or held: a journal, a conference, a gallery.', max: 200 },
  year: { code: 'year', type: 'number', label: 'Year', help: 'The year it came out or happened. Lists group by it.' },
  event_name: { code: 'event_name', type: 'text', label: 'Event', help: 'The name of the event, e.g. a conference or festival.', max: 200 },
  event_date: { code: 'event_date', type: 'date', label: 'Date', help: 'The day it happens or happened. Today or later lists as upcoming.' },
  event_end: { code: 'event_end', type: 'date', label: 'End date', help: 'Last day, for events longer than a day. Leave empty otherwise.' },
  location: { code: 'location', type: 'text', label: 'Location', help: 'City, address or "Online".', max: 300 },
  external_url: { code: 'external_url', type: 'link', label: 'Link', help: 'Where to read, watch or buy it elsewhere.' },
  slides_url: { code: 'slides_url', type: 'link', label: 'Slides', help: 'Link to the slides, if they are online.' },
  doi: { code: 'doi', type: 'text', label: 'DOI', help: 'The digital object identifier, e.g. 10.1000/xyz123.', max: 200 },
  client: { code: 'client', type: 'text', label: 'Client', help: 'Who the work was for.', max: 200 },
  role: { code: 'role', type: 'text', label: 'Your role', help: 'What you did on it.', max: 200 },
  cover_image: { code: 'cover_image', type: 'media', label: 'Cover image', help: 'The main picture. Shown in lists and at the top, and used when shared unless you set a share image.' },
} as const satisfies Record<CollectionField, FieldSpec>;

/** A kind's fields; for entries, the common fields plus the collection's extra fields (menu order, unknown codes ignored). */
export function fieldsFor(kind: string, extra: readonly string[] = []): readonly FieldSpec[] {
  const spec = kindSpec(kind);
  if (!spec) return [];
  if (kind !== 'entry') return spec.fields;
  return [...spec.fields, ...COLLECTION_FIELDS.filter((c) => extra.includes(c)).map((c) => ENTRY_FIELD_MENU[c])];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fieldSchema(f: FieldSpec): z.ZodType {
  switch (f.type) {
    case 'text':
      return z.string().max(f.max ?? 300);
    case 'textarea':
      return z.string().max(f.max ?? 5000);
    case 'richtext':
      return z.string().max(100_000).transform(sanitizeHtml);
    case 'date':
      return z.string().regex(DATE).or(z.literal(''));
    case 'datetime':
      return z.string().regex(DATETIME).or(z.literal(''));
    case 'select':
      return z.enum((f.options ?? ['']) as [string, ...string[]]).or(z.literal(''));
    case 'media':
      return z.string().regex(UUID).or(z.literal(''));
    case 'link':
      return z.string().max(2000).refine((v) => v === '' || safeUrl(v) !== '', 'unsafe_url');
    case 'boolean':
      return z.boolean();
    case 'number':
      return z.number().finite().nullable();
  }
}

/** Strict schema for a kind's `fields` object: every key must be a declared field. All keys are optional on save. */
export function fieldsSchema(kind: string, extra: readonly string[] = []): z.ZodType<Record<string, unknown>> {
  if (!kindSpec(kind)) return z.never() as unknown as z.ZodType<Record<string, unknown>>;
  const shape: Record<string, z.ZodType> = {};
  for (const f of fieldsFor(kind, extra)) shape[f.code] = fieldSchema(f).optional();
  return z.strictObject(shape) as unknown as z.ZodType<Record<string, unknown>>;
}

/** Field codes of a kind that hold a media uuid. */
export const mediaFieldCodes = (kind: string, extra: readonly string[] = []): string[] => fieldsFor(kind, extra).filter((f) => f.type === 'media').map((f) => f.code);

/** Required fields that are empty (checked at publish, not on draft saves). */
export function missingRequired(kind: string, fields: Record<string, unknown>, extra: readonly string[] = []): string[] {
  return fieldsFor(kind, extra).filter((f) => f.required && (fields[f.code] === undefined || fields[f.code] === null || fields[f.code] === '')).map((f) => f.code);
}

/** URL-safe slug from a title: lowercase a-z0-9 and single hyphens, at most 80 characters. */
export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '') || 'untitled'
  );
}

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
