// Block schemas (standards/CONTENT_MODEL.md section 3): one zod schema per block, shared by the editor, the API and
// the renderer. Parsing also cleans: rich text is sanitized, URLs are checked, unknown keys are an error.

import { z } from 'zod';
import { COLLECTION_CODE_RE, LIST_STYLES } from './collections.ts';
import { plainText, safeUrl, sanitizeHtml } from './sanitize.ts';

export const BLOCK_TYPES = ['rich_text', 'heading', 'image', 'gallery', 'quote', 'embed', 'button', 'columns', 'form', 'snippet', 'code', 'divider', 'collection_list'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/** Embed providers and the hosts each one may use. Anything else is refused. */
export const EMBED_PROVIDERS = {
  youtube: ['youtube.com', 'www.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'youtube-nocookie.com'],
  vimeo: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
  spotify: ['open.spotify.com'],
  soundcloud: ['soundcloud.com', 'www.soundcloud.com', 'w.soundcloud.com'],
} as const satisfies Record<string, readonly string[]>;
export type EmbedProvider = keyof typeof EMBED_PROVIDERS;

const MAX_COLUMNS = 4;
const MAX_GALLERY = 60;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'uuid');
const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/).optional();
const text = (max: number) => z.string().max(max);
/** http(s), mailto, or a relative path. Rejected (not silently emptied) when unsafe, so the editor can tell the writer. */
const link = z.string().max(2000).refine((v) => v === '' || safeUrl(v) !== '', 'unsafe_url');

const embedUrl = z.string().max(2000).superRefine((v, ctx) => {
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'embed_url_must_be_https' });
  } catch {
    ctx.addIssue({ code: 'custom', message: 'embed_url_invalid' });
  }
});

const leaf = [
  z.strictObject({ id, type: z.literal('rich_text'), html: z.string().max(100_000).transform(sanitizeHtml) }),
  z.strictObject({ id, type: z.literal('heading'), level: z.number().int().min(2).max(4).default(2), text: text(300) }),
  z.strictObject({ id, type: z.literal('image'), media_uuid: uuid, alt: text(500).optional(), caption: text(500).optional(), link_url: link.optional() }),
  z.strictObject({ id, type: z.literal('gallery'), media_uuids: z.array(uuid).max(MAX_GALLERY), layout: z.enum(['grid', 'carousel']).default('grid'), caption: text(500).optional() }),
  z.strictObject({ id, type: z.literal('quote'), text: text(2000), source: text(200).default(''), outlet: text(200).default('') }),
  z.strictObject({ id, type: z.literal('embed'), provider: z.enum(Object.keys(EMBED_PROVIDERS) as [EmbedProvider, ...EmbedProvider[]]), url: embedUrl, title: text(200).default('') }),
  z.strictObject({ id, type: z.literal('button'), label: z.string().min(1).max(100), url: link, style: z.enum(['primary', 'secondary']).default('primary') }),
  z.strictObject({ id, type: z.literal('form'), form_uuid: uuid }),
  z.strictObject({ id, type: z.literal('snippet'), snippet_uuid: uuid }),
  z.strictObject({ id, type: z.literal('code'), language: z.string().max(30).regex(/^[a-z0-9+#-]*$/i).default(''), code: text(20_000) }),
  z.strictObject({ id, type: z.literal('divider') }),
  // A collection's list on any page; `style` overrides the collection's own list style. The code is checked
  // against the item's site on save (unknown_collection).
  z.strictObject({ id, type: z.literal('collection_list'), collection: z.string().regex(COLLECTION_CODE_RE, 'collection_code'), limit: z.number().int().min(1).max(50).default(6), style: z.enum(LIST_STYLES).optional() }),
] as const;

const leafBlock = z.discriminatedUnion('type', leaf).superRefine((b, ctx) => {
  if (b.type !== 'embed') return;
  let host = '';
  try {
    host = new URL(b.url).hostname.toLowerCase();
  } catch {
    return; // reported by embedUrl
  }
  if (!(EMBED_PROVIDERS[b.provider] as readonly string[]).includes(host)) ctx.addIssue({ code: 'custom', path: ['url'], message: 'embed_host_not_allowed' });
});

const columnsBlock = z.strictObject({
  id,
  type: z.literal('columns'),
  columns: z.array(z.strictObject({ blocks: z.array(leafBlock).max(40) })).min(2).max(MAX_COLUMNS),
});

export const blockSchema = z.union([columnsBlock, leafBlock]);
export const blocksSchema = z.array(blockSchema).max(300);

export type Block = z.infer<typeof blockSchema>;

export type BlockResult = { ok: true; blocks: Block[] } | { ok: false; issues: { path: string; message: string }[] };

/** Validate and clean a body; `allowed` is the kind's block list (a block outside it is an issue). */
export function parseBlocks(input: unknown, allowed: readonly BlockType[] = BLOCK_TYPES): BlockResult {
  const r = blocksSchema.safeParse(input);
  if (!r.success) return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  const issues: { path: string; message: string }[] = [];
  const walk = (list: readonly Block[], base: string) =>
    list.forEach((b, i) => {
      if (!allowed.includes(b.type)) issues.push({ path: `${base}${i}.type`, message: `block_not_allowed:${b.type}` });
      if (b.type === 'columns') b.columns.forEach((c, j) => walk(c.blocks, `${base}${i}.columns.${j}.blocks.`));
    });
  walk(r.data, '');
  return issues.length ? { ok: false, issues } : { ok: true, blocks: r.data };
}

/** Visit every block, columns included. */
export function walkBlocks(blocks: readonly Block[], fn: (b: Block) => void): void {
  for (const b of blocks) {
    fn(b);
    if (b.type === 'columns') for (const c of b.columns) walkBlocks(c.blocks, fn);
  }
}

/** Media uuids a body points at (images and galleries). */
export function blockMedia(blocks: readonly Block[]): string[] {
  const out = new Set<string>();
  walkBlocks(blocks, (b) => {
    if (b.type === 'image') out.add(b.media_uuid);
    if (b.type === 'gallery') b.media_uuids.forEach((m) => out.add(m));
  });
  return [...out];
}

/** Snippet uuids a body places by reference. */
export function blockSnippets(blocks: readonly Block[]): string[] {
  const out = new Set<string>();
  walkBlocks(blocks, (b) => {
    if (b.type === 'snippet') out.add(b.snippet_uuid);
  });
  return [...out];
}

/** Collection codes a body lists (collection_list blocks). */
export function blockCollections(blocks: readonly Block[]): string[] {
  const out = new Set<string>();
  walkBlocks(blocks, (b) => {
    if (b.type === 'collection_list') out.add(b.collection);
  });
  return [...out];
}

/** Plain text of a body, for the search index and summaries. */
export function blocksText(blocks: readonly Block[]): string {
  const parts: string[] = [];
  walkBlocks(blocks, (b) => {
    if (b.type === 'rich_text') parts.push(plainText(b.html));
    else if (b.type === 'heading') parts.push(b.text);
    else if (b.type === 'quote') parts.push(b.text, b.source, b.outlet);
    else if (b.type === 'button') parts.push(b.label);
    else if (b.type === 'image' && b.caption) parts.push(b.caption);
    else if (b.type === 'gallery' && b.caption) parts.push(b.caption);
  });
  return parts.filter(Boolean).join('\n');
}
