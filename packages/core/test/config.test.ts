import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { demoSiteConfigSchema, findPlaceholders, loadConfig, parseConfig, parseJsonc, siteConfigSchema } from '../src/config.ts';

const root = new URL('../../../', import.meta.url);
const demoPath = new URL('config/demo.site.config.jsonc', root).pathname;
const templatePath = new URL('../site.config.jsonc', root).pathname;
// A site made by tools/new-site.mjs has its own project id here; these two checks are about the untouched template.
const isTemplate = /"id"\s*:\s*"REPLACE_ME"/.test(readFileSync(templatePath, 'utf8'));

describe('parseJsonc', () => {
  it('keeps // and /* inside strings, drops real comments and trailing commas', () => {
    const v = parseJsonc(`{
      // comment
      "url": "https://a.example/x//y", /* block */
      "glob": "a/*b*/c", // trailing
      "list": [1, 2,],
    }`) as Record<string, unknown>;
    expect(v).toEqual({ url: 'https://a.example/x//y', glob: 'a/*b*/c', list: [1, 2] });
  });

  it('handles escaped quotes in strings', () => {
    expect(parseJsonc(String.raw`{"a": "q\" // not a comment"}`)).toEqual({ a: 'q" // not a comment' });
  });
});

describe('config schema', () => {
  it('parses the demo config', async () => {
    const c = await loadConfig(demoPath, { demo: true });
    expect(c.project.id).toBe('demo');
    expect(c.sites.map((s) => s.code)).toEqual(['main', 'talent']);
    expect(c.sites[0]!.locales).toEqual(['en', 'es']);
    expect(c.auth.mode).toBe('access');
  });

  it('the demo config needs demo mode: its *.localhost Access team domain is refused otherwise', async () => {
    await expect(loadConfig(demoPath)).rejects.toThrow(/access_team_domain: a \*\.localhost Access team domain is allowed in demo mode only/);
  });

  it('rejects a localhost Access team domain outside demo mode, accepts it in demo mode', () => {
    const demo = parseJsonc(readFileSync(demoPath, 'utf8')) as Record<string, any>;
    for (const team of ['dev-access.localhost', 'a.b.localhost']) {
      const text = JSON.stringify({ ...demo, cloudflare: { ...demo.cloudflare, access_team_domain: team } });
      expect(() => parseConfig(text)).toThrow(/demo mode only/);
      expect(parseConfig(text, { demo: true }).cloudflare.access_team_domain).toBe(team);
      expect(siteConfigSchema.safeParse(JSON.parse(text)).success).toBe(false);
      expect(demoSiteConfigSchema.safeParse(JSON.parse(text)).success).toBe(true);
    }
    const real = JSON.stringify({ ...demo, cloudflare: { ...demo.cloudflare, access_team_domain: 'acme.cloudflareaccess.com' } });
    expect(parseConfig(real).cloudflare.access_team_domain).toBe('acme.cloudflareaccess.com');
    const lookalike = JSON.stringify({ ...demo, cloudflare: { ...demo.cloudflare, access_team_domain: 'notlocalhost.example.com' } });
    expect(parseConfig(lookalike).cloudflare.access_team_domain).toBe('notlocalhost.example.com');
  });

  it.skipIf(!isTemplate)('rejects the template while REPLACE_ME remains', async () => {
    await expect(loadConfig(templatePath)).rejects.toThrow(/REPLACE_ME still set at project\.id/);
  });

  it.skipIf(!isTemplate)('the template with every placeholder filled in is valid (schema covers every key)', () => {
    const text = readFileSync(templatePath, 'utf8').replaceAll('["REPLACE_ME"]', '["a@acme.com"]').replaceAll('REPLACE_ME', 'acme');
    expect(findPlaceholders(parseJsonc(text))).toEqual([]);
    expect(parseConfig(text).project.id).toBe('acme');
  });

  it('rejects unknown keys and unsafe MCP tools', () => {
    const demo = parseJsonc(readFileSync(demoPath, 'utf8')) as Record<string, any>;
    const bad1 = JSON.stringify({ ...demo, surprise: 1 });
    expect(() => parseConfig(bad1, { demo: true })).toThrow(/surprise|Unrecognized/);
    const bad2 = JSON.stringify({ ...demo, mcp: { ...demo.mcp, write_tools: ['publish_page'] } });
    expect(() => parseConfig(bad2, { demo: true })).toThrow(/no publish or delete/);
  });

  it('collections: the demo ones parse; codes unique in the project, prefix format, list style, field menu, known site', () => {
    const demo = parseJsonc(readFileSync(demoPath, 'utf8')) as Record<string, any>;
    const c = parseConfig(JSON.stringify(demo), { demo: true });
    expect(c.collections.map((x) => `${x.site}/${x.code}/${x.list_style}`)).toEqual([
      'main/blog/feed', 'main/portfolio/grid', 'main/publications/by_year', 'main/presentations/by_year', 'talent/talent_blog/feed', 'talent/projects/curated',
    ]);
    const blog = demo.collections[0];
    const withCols = (cols: unknown[]) => JSON.stringify({ ...demo, collections: cols });
    const bad = (col: Record<string, unknown>, re: RegExp) => expect(() => parseConfig(withCols([blog, { ...blog, code: 'second', path_prefix: '/second/', ...col }]), { demo: true })).toThrow(re);
    bad({ code: 'blog' }, /collection code blog is used twice/);
    bad({ code: 'Blog' }, /collections\.1\.code/);
    bad({ path_prefix: 'second/' }, /collections\.1\.path_prefix/);
    bad({ path_prefix: '/Second/' }, /collections\.1\.path_prefix/);
    bad({ path_prefix: '/' }, /collections\.1\.path_prefix/);
    bad({ path_prefix: '/blog/' }, /path_prefix \/blog\/ is used twice on site main/);
    bad({ path_prefix: '/es/' }, /may not start with the locale code es/);
    bad({ list_style: 'carousel' }, /collections\.1\.list_style/);
    bad({ fields: ['isbn'] }, /collections\.1\.fields/);
    bad({ fields: ['year', 'year'] }, /fields must be unique/);
    bad({ site: 'nowhere' }, /unknown site nowhere/);
    bad({ page_size: 0 }, /collections\.1\.page_size/);
    bad({ surprise: true }, /surprise|Unrecognized/);
    // The same prefix on another site is fine (talent_blog is /blog/ too); no collections at all is fine.
    expect(parseConfig(withCols([blog, { ...blog, code: 'other', site: 'talent' }]), { demo: true }).collections).toHaveLength(2);
    expect(parseConfig(withCols([]), { demo: true }).collections).toEqual([]);
  });

  it('a value merely containing REPLACE_ME counts as unset', () => {
    expect(findPlaceholders({ a: { b: ['x', 'REPLACE_ME.com'] } })).toEqual(['a.b[1]']);
  });
});
