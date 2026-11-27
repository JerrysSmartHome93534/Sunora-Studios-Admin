// HTML allow-list sanitizer (standards/CONTENT_MODEL.md section 3: rich text is "sanitized on save and on render").
// No DOM: a tokenizer over tags, so it runs in Workers. Tags outside the list are dropped (their text is kept);
// script-like elements are dropped WITH their content. Attributes are never copied: the only one written is a
// checked `href` on <a>. Output is rebuilt from the token stream, so on*, style, class, src and friends cannot survive.

const ALLOWED = new Set(['p', 'strong', 'em', 's', 'u', 'a', 'ul', 'ol', 'li', 'br', 'blockquote', 'h2', 'h3', 'h4', 'code', 'pre', 'hr']);
const VOID = new Set(['br', 'hr']);
const ALIAS: Record<string, string> = { b: 'strong', i: 'em', strike: 's', del: 's', h1: 'h2', h5: 'h4', h6: 'h4' };
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'textarea', 'title', 'head', 'form', 'select', 'frameset', 'applet', 'xmp', 'plaintext']);

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', nbsp: ' ', sol: '/', lpar: '(', rpar: ')' };

/** Decode the entities a browser would decode inside an attribute value (so `&#106;avascript:` is seen as javascript:). */
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (m, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (hex || dec) {
      const cp = hex ? parseInt(hex, 16) : parseInt(dec!, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return NAMED[name!.toLowerCase()] ?? m;
  });
}

const escText = (s: string) => s.replace(/&(?!#?\w{1,8};)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** http(s), mailto, or a relative path/anchor. Returns '' for anything else (javascript:, data:, vbscript:, //host ...). */
export function safeUrl(raw: unknown): string {
  const u = String(raw ?? '').trim();
  if (!u || u.length > 2000) return '';
  // browsers ignore control characters and spaces inside the scheme
  // eslint-disable-next-line no-control-regex
  const flat = decodeEntities(u).replace(/[\u0000- \u007f-\u009f]+/g, '');
  if (/^(https?:\/\/|mailto:)/i.test(flat)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(flat)) return '';
  return flat.startsWith('//') || flat.startsWith('\\') ? '' : u;
}

function hrefOf(attrs: string): string {
  const m = /(?:^|[\s"'/])href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  const raw = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  return safeUrl(decodeEntities(raw));
}

const MAX_HTML = 100_000;

export function sanitizeHtml(input: unknown): string {
  const src = String(input ?? '').slice(0, MAX_HTML).replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<![^>]*>?/g, '').replace(/<\?[\s\S]*?(\?>|$)/g, '');
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let out = '';
  let last = 0;
  let skip: string | null = null;
  const stack: string[] = [];
  for (let m = tag.exec(src); m; m = tag.exec(src)) {
    const text = src.slice(last, m.index);
    last = tag.lastIndex;
    if (!skip) out += escText(text);
    const closing = m[1] === '/';
    const raw = m[2]!.toLowerCase();
    if (skip) {
      if (closing && raw === skip) skip = null;
      continue;
    }
    if (!closing && DROP_WITH_CONTENT.has(raw)) {
      skip = raw;
      continue;
    }
    const name = ALIAS[raw] ?? raw;
    if (!ALLOWED.has(name)) continue;
    if (VOID.has(name)) {
      if (!closing) out += `<${name}>`;
      continue;
    }
    if (closing) {
      const i = stack.lastIndexOf(name);
      if (i < 0) continue;
      while (stack.length > i) out += `</${stack.pop()}>`;
    } else if (name === 'a') {
      const href = hrefOf(m[3] ?? '');
      if (!href) continue; // an <a> with no safe href is just text
      stack.push('a');
      out += /^https?:/i.test(href) ? `<a href="${escAttr(href)}" rel="noopener noreferrer">` : `<a href="${escAttr(href)}">`;
    } else {
      stack.push(name);
      out += `<${name}>`;
    }
  }
  if (!skip) out += escText(src.slice(last));
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

/** Visible text of (sanitized or raw) HTML, whitespace collapsed. Used for search bodies, summaries and diffs. */
export function plainText(html: unknown): string {
  return decodeEntities(
    String(html ?? '')
      .replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<\/(p|li|h[1-6]|blockquote|pre|div)>|<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Escape text for an HTML text node or a double-quoted attribute. */
export const escapeHtml = (s: unknown): string => escAttr(String(s ?? ''));
