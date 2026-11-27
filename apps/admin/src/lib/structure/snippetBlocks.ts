// Snippet blocks as plain objects, edited with a simple form per type. The Worker validates and cleans them again on save
// (blocks.ts parseBlocks); this only stops an obviously incomplete block from being sent.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Block = { type: string; [field: string]: any };

/** Block types the form edits (snippets cannot hold snippets, forms, galleries or columns in v1). */
export const FORM_TYPES = ['rich_text', 'heading', 'image', 'quote', 'button', 'embed', 'code', 'divider'] as const;

export function newBlock(type: string): Block {
  switch (type) {
    case 'rich_text':
      return { type, html: '' };
    case 'heading':
      return { type, level: 2, text: '' };
    case 'image':
      return { type, media_uuid: '', alt: '' };
    case 'quote':
      return { type, text: '', source: '', outlet: '' };
    case 'button':
      return { type, label: '', url: '', style: 'primary' };
    case 'embed':
      return { type, provider: 'youtube', url: '', title: '' };
    case 'code':
      return { type, language: '', code: '' };
    default:
      return { type };
  }
}

export type BlockProblem = 'image_needs_media' | 'button_needs_label' | 'embed_needs_https' | 'heading_needs_text' | 'quote_needs_text';

/** What stops this block from being saved, or null. */
export function blockProblem(b: Block): BlockProblem | null {
  switch (b.type) {
    case 'image':
      return b.media_uuid ? null : 'image_needs_media';
    case 'button':
      return String(b.label ?? '').trim() ? null : 'button_needs_label';
    case 'embed':
      return /^https:\/\/\S+$/.test(String(b.url ?? '')) ? null : 'embed_needs_https';
    case 'heading':
      return String(b.text ?? '').trim() ? null : 'heading_needs_text';
    case 'quote':
      return String(b.text ?? '').trim() ? null : 'quote_needs_text';
    default:
      return null;
  }
}

/** Fields the form leaves empty are dropped before sending (the schema wants absent, not ''), except text the schema defaults. */
export function cleanBlocks(blocks: readonly Block[]): Block[] {
  return blocks.map((b) => {
    const out: Block = { type: b.type };
    for (const [k, v] of Object.entries(b)) {
      if (k === 'type') continue;
      if (v === '' && ['alt', 'caption', 'link_url'].includes(k)) continue;
      out[k] = v;
    }
    return out;
  });
}

/** Text fields the form binds to must exist, or the inputs would bind to undefined. Existing blocks may lack optional ones. */
export function fillDefaults(blocks: readonly Block[]): Block[] {
  const text: Record<string, string[]> = { rich_text: ['html'], heading: ['text'], image: ['media_uuid', 'alt', 'caption'], quote: ['text', 'source', 'outlet'], button: ['label', 'url'], embed: ['url', 'title'], code: ['language', 'code'] };
  return blocks.map((b) => {
    const out: Block = { ...b };
    // older rows kept a button's link under `href`; the block schema calls it `url`
    if (b.type === 'button' && typeof out.url !== 'string' && typeof out.href === 'string') {
      out.url = out.href;
      delete out.href;
    }
    for (const f of text[b.type] ?? []) if (typeof out[f] !== 'string') out[f] = '';
    return out;
  });
}
