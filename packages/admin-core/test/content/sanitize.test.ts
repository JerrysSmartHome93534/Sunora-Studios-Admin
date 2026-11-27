import { describe, expect, it } from 'vitest';
import { parseBlocks, blockMedia, blockSnippets, blocksText } from '@tpl/core/blocks';
import { fieldsSchema, slugify } from '@tpl/core/kinds';
import { escapeHtml, plainText, safeUrl, sanitizeHtml } from '@tpl/core/sanitize';
import { scriptAllowed } from '../../src/modules/content/settings.ts';
import { seoChecks, seoTitle, truncate } from '@tpl/core/seo';

describe('sanitizeHtml', () => {
  it('drops script, style and iframe with their content', () => {
    expect(sanitizeHtml('<p>a</p><script>alert(1)</script><p>b</p>')).toBe('<p>a</p><p>b</p>');
    expect(sanitizeHtml('x<style>body{display:none}</style>y')).toBe('xy');
    expect(sanitizeHtml('<iframe src="https://evil.example"></iframe>ok')).toBe('ok');
    expect(sanitizeHtml('<svg><script>alert(1)</script></svg>t')).toBe('t');
    expect(sanitizeHtml('<SCRIPT>alert(1)</SCRIPT>t')).toBe('t');
    expect(sanitizeHtml('<scr<script>ipt>alert(1)</scr</script>ipt>')).not.toMatch(/<script/i);
  });

  it('strips every on* handler and all other attributes', () => {
    expect(sanitizeHtml('<p onclick="x()" onmouseover=y() style="color:red" class="c" id="i">t</p>')).toBe('<p>t</p>');
    expect(sanitizeHtml('<img src=x onerror=alert(1)>t')).toBe('t');
    expect(sanitizeHtml('<a href="https://ok.example" onclick="x()" target="_blank">l</a>')).toBe('<a href="https://ok.example" rel="noopener noreferrer">l</a>');
    expect(sanitizeHtml('<b/onclick=alert(1)>t</b>')).toBe('<strong>t</strong>');
    expect(sanitizeHtml('<p\nonclick\n=\nalert(1)>t</p>')).toBe('<p>t</p>');
  });

  it('removes javascript:, data: and vbscript: links however they are written', () => {
    for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', '&#106;avascript:alert(1)', '&#x6A;avascript:alert(1)', 'javascript&colon;alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', '//evil.example/x', '\u0001javascript:alert(1)']) {
      const out = sanitizeHtml(`<a href="${bad}">click</a>`);
      expect(out, bad).toBe('click');
    }
    expect(sanitizeHtml("<a href='javascript:alert(1)'>c</a>")).toBe('c');
    expect(sanitizeHtml('<a href=javascript:alert(1)>c</a>')).toBe('c');
  });

  it('keeps the allowed markup, relative and mailto links', () => {
    const html = '<h2>T</h2><p>a <strong>b</strong> <em>c</em> <u>d</u> <s>e</s></p><ul><li>x</li></ul><ol><li>y</li></ol><blockquote>q</blockquote><pre><code>c</code></pre><hr><br>';
    expect(sanitizeHtml(html)).toBe(html);
    expect(sanitizeHtml('<a href="/about/">a</a><a href="#top">b</a><a href="mailto:a@b.example">c</a>')).toBe('<a href="/about/">a</a><a href="#top">b</a><a href="mailto:a@b.example">c</a>');
    expect(sanitizeHtml('<b>x</b><i>y</i><h1>z</h1>')).toBe('<strong>x</strong><em>y</em><h2>z</h2>');
  });

  it('escapes stray markup, closes open tags, ignores stray closers, and drops comments', () => {
    expect(sanitizeHtml('a < b && c > d')).toBe('a &lt; b &amp;&amp; c &gt; d');
    expect(sanitizeHtml('<p><strong>open')).toBe('<p><strong>open</strong></p>');
    expect(sanitizeHtml('x</p></em>y')).toBe('xy');
    expect(sanitizeHtml('a<!-- <script>x</script> -->b')).toBe('ab');
    expect(sanitizeHtml('a<!--never closed <script>x</script>')).toBe('a');
    expect(sanitizeHtml('<p>unclosed <script>alert(1)')).toBe('<p>unclosed </p>');
    expect(sanitizeHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(sanitizeHtml(null)).toBe('');
  });

  it('is idempotent and leaves nothing a browser would run', () => {
    const nasty = '<p>x</p><img src=x onerror=alert(1)><a href="javascript:1">j</a><script>1</script><b onmouseover=1>z</b>"><svg onload=1>';
    const once = sanitizeHtml(nasty);
    expect(sanitizeHtml(once)).toBe(once);
    expect(once).not.toMatch(/on\w+\s*=|javascript:|<script|<img|<svg/i);
  });

  it('safeUrl, plainText and escapeHtml', () => {
    expect(safeUrl('https://a.example/x')).toBe('https://a.example/x');
    expect(safeUrl('/rel')).toBe('/rel');
    expect(safeUrl('javascript:x')).toBe('');
    expect(safeUrl('')).toBe('');
    expect(plainText('<p>Hello <b>world</b></p><p>two &amp; three</p>')).toBe('Hello world two & three');
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});

describe('blocks', () => {
  const u = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  it('parses every block type, adds defaults, and sanitizes rich text on the way in', () => {
    const r = parseBlocks([
      { type: 'rich_text', html: '<p onclick="x">a</p><script>1</script>' },
      { type: 'heading', text: 'H' },
      { type: 'image', media_uuid: u(1), alt: 'a' },
      { type: 'gallery', media_uuids: [u(2), u(3)] },
      { type: 'quote', text: 'q' },
      { type: 'embed', provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc' },
      { type: 'button', label: 'Go', url: '/go/' },
      { type: 'columns', columns: [{ blocks: [{ type: 'divider' }] }, { blocks: [{ type: 'snippet', snippet_uuid: u(4) }] }] },
      { type: 'form', form_uuid: u(5) },
      { type: 'snippet', snippet_uuid: u(6) },
      { type: 'code', code: '<script>alert(1)</script>', language: 'html' },
      { type: 'divider' },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.blocks[0]).toEqual({ type: 'rich_text', html: '<p>a</p>' });
    expect(r.blocks[1]).toMatchObject({ level: 2 });
    expect(r.blocks[10]).toMatchObject({ code: '<script>alert(1)</script>' }); // code is data: the renderer escapes it, nothing runs
    expect(blockMedia(r.blocks).sort()).toEqual([u(1), u(2), u(3)]);
    expect(blockSnippets(r.blocks).sort()).toEqual([u(4), u(6)]);
    expect(blocksText(r.blocks)).toContain('a\nH');
  });

  it('allows only listed embed providers on their own hosts, over https', () => {
    const embed = (provider: string, url: string) => parseBlocks([{ type: 'embed', provider, url }]);
    expect(embed('youtube', 'https://youtu.be/abc').ok).toBe(true);
    expect(embed('vimeo', 'https://player.vimeo.com/video/1').ok).toBe(true);
    expect(embed('spotify', 'https://open.spotify.com/track/1').ok).toBe(true);
    expect(embed('youtube', 'https://evil.example/watch').ok).toBe(false);
    expect(embed('youtube', 'https://youtube.com.evil.example/x').ok).toBe(false);
    expect(embed('youtube', 'http://www.youtube.com/watch').ok).toBe(false);
    expect(embed('youtube', 'javascript:alert(1)').ok).toBe(false);
    expect(embed('vimeo', 'https://youtube.com/x').ok).toBe(false);
    expect(embed('tiktok', 'https://tiktok.com/x').ok).toBe(false);
  });

  it('rejects unknown keys and types, unsafe button links, bad uuids, nested columns, and blocks the kind does not allow', () => {
    expect(parseBlocks([{ type: 'image', media_uuid: u(1), extra: 1 }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'marquee' }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'button', label: 'x', url: 'javascript:alert(1)' }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'button', label: 'x', url: 'https://ok.example' }]).ok).toBe(true);
    expect(parseBlocks([{ type: 'image', media_uuid: 'not-a-uuid' }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'columns', columns: [{ blocks: [{ type: 'columns', columns: [] }] }, { blocks: [] }] }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'columns', columns: [{ blocks: [] }] }]).ok).toBe(false); // at least two columns
    const r = parseBlocks([{ type: 'columns', columns: [{ blocks: [{ type: 'code', code: 'x' }] }, { blocks: [] }] }], ['columns', 'divider']);
    expect(r).toEqual({ ok: false, issues: [{ path: '0.columns.0.blocks.0.type', message: 'block_not_allowed:code' }] });
    expect(parseBlocks('nope').ok).toBe(false);
  });
});

describe('kinds, seo helpers', () => {
  it('field schemas are strict and clean richtext', () => {
    const s = fieldsSchema('entry', ['event_date', 'venue', 'external_url', 'year']);
    expect(s.safeParse({ event_date: '2026-12-01', venue: 'Hall', year: 2026 }).success).toBe(true);
    expect(s.safeParse({ event_date: 'tomorrow' }).success).toBe(false);
    expect(s.safeParse({ nope: 1 }).success).toBe(false);
    expect(s.safeParse({ doi: '10.1/x' }).success, 'a menu field the collection did not pick').toBe(false);
    expect(s.safeParse({ external_url: 'javascript:alert(1)' }).success).toBe(false);
    expect(fieldsSchema('entry').safeParse({ venue: 'x' }).success, 'no extra fields without a collection').toBe(false);
    expect(fieldsSchema('home').parse({ intro: '<p onclick=1>x</p><script>1</script>' })).toEqual({ intro: '<p>x</p>' });
    expect(fieldsSchema('nope').safeParse({}).success).toBe(false);
  });

  it('slugify, titles, truncation and checks', () => {
    expect(slugify('  Héllo, Wörld! 2026 ')).toBe('hello-world-2026');
    expect(slugify('!!!')).toBe('untitled');
    expect(seoTitle('%s | Acme', 'Home')).toBe('Home | Acme');
    expect(seoTitle('| Acme', 'Home')).toBe('Home | Acme');
    expect(truncate('one two three four', 10)).toBe('one two…');
    const codes = (t: string) => seoChecks({ title: t, summary: '', seo_title: '', seo_description: '', canonical_url: null, is_noindex: false }).map((c) => c.code);
    expect(codes('')).toEqual(['title_missing', 'seo_description_missing']);
    expect(codes('x'.repeat(80))).toEqual(['seo_title_long', 'seo_description_missing']);
  });

  it('scriptAllowed accepts https URLs on a listed origin only', () => {
    const o = ['https://cdn.example.com'];
    expect(scriptAllowed('https://cdn.example.com/a.js', o)).toBe(true);
    for (const bad of ['http://cdn.example.com/a.js', 'https://cdn.example.com', 'https://cdn.example.com.evil.example/a.js', 'https://evil.example/a.js', '<script>x</script>', 'alert(1)', 'https://u:p@cdn.example.com/a.js', ' https://cdn.example.com/a.js', '//cdn.example.com/a.js']) expect(scriptAllowed(bad, o), bad).toBe(false);
  });
});
