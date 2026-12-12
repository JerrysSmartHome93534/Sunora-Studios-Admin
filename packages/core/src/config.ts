import { z } from 'zod';
import { COLLECTION_CODE_RE, COLLECTION_FIELDS, LIST_STYLES, PATH_PREFIX_RE } from './collections.ts';

// ---------------------------------------------------------------------------
// JSONC (JSON with // and /* */ comments and trailing commas)
// ---------------------------------------------------------------------------

/** Turn JSONC text into JSON text. Comment markers inside strings are left alone. */
export function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('config: unterminated /* comment');
      out += ' ';
      i = end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return removeTrailingCommas(out);
}

function removeTrailingCommas(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === ',') {
      let j = i + 1;
      while (j < n && /\s/.test(text[j]!)) j++;
      if (text[j] !== '}' && text[j] !== ']') out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function parseJsonc(text: string): unknown {
  return JSON.parse(stripJsonc(text));
}

// ---------------------------------------------------------------------------
// Schema: every key of site.config.jsonc, nothing else (strict)
// ---------------------------------------------------------------------------

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase a-z, 0-9 and hyphens');
const code = z.string().regex(/^[a-z0-9_]+$/, 'a-z, 0-9 and underscore');
const host = z.string().regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'lowercase hostname');
const locale = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/, 'language tag such as en or pt-BR');
const fraction = z.number().min(0).max(1);
const posInt = z.int().positive();
const cron = z.string().regex(/^\S+( \S+){4}$/, 'five-field cron expression');

const redirect = z.strictObject({
  from: host,
  to: host,
  status: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]),
});

const site = z.strictObject({
  code,
  host_primary: host,
  hosts_preview: z.array(host),
  theme: z.string().min(1),
  locales: z.array(locale).min(1).refine((l) => new Set(l).size === l.length, 'locales must be unique'),
  is_launched: z.boolean(),
  rum_site_tag: z.string().min(1).nullable(),
});

// Collections (CONTENT_MODEL.md section 2): entries are split into these per site. Code is unique in the project.
const collection = z.strictObject({
  code: z.string().regex(COLLECTION_CODE_RE, 'lowercase a-z, 0-9 and underscore, starting with a letter'),
  label: z.string().trim().min(1).max(60),
  site: code,
  path_prefix: z.string().max(100).regex(PATH_PREFIX_RE, 'a path such as /blog/ (lowercase, leading and trailing slash)'),
  list_style: z.enum(LIST_STYLES),
  show_dates: z.boolean(),
  feed: z.boolean(),
  page_size: z.int().min(1).max(100),
  fields: z.array(z.enum(COLLECTION_FIELDS)).refine((f) => new Set(f).size === f.length, 'fields must be unique'),
});

const modules = z.strictObject({
  overview: z.boolean(),
  health: z.boolean(),
  analytics: z.boolean(),
  visits: z.boolean(),
  inbox: z.boolean(),
  contacts: z.boolean(),
  content: z.boolean(),
  media: z.boolean(),
  board: z.boolean(),
  audit: z.boolean(),
  releases: z.boolean(),
  data_health: z.boolean(),
  mcp_usage: z.boolean(),
  budget: z.boolean(),
  settings: z.boolean(),
  helpdesk: z.boolean(),
  crm: z.boolean(),
  booking: z.boolean(),
});

/** True for `localhost` and any `*.localhost` name: the dev-access identity server's home, never a real Access team. */
export const isLocalhostHost = (h: string): boolean => /(^|\.)localhost$/.test(h);

function buildSiteConfigSchema(demo: boolean) {
  return z
  .strictObject({
    template: z.strictObject({ name: z.string().min(1), version: z.string().regex(/^\d+\.\d+\.\d+$/) }),
    project: z.strictObject({
      id: slug,
      name: z.string().min(1),
      timezone: z.string().min(1),
      locale: locale,
    }),
    cloudflare: z.strictObject({
      account_id: z.string().min(1),
      // A *.localhost team domain points the Worker at tools/dev-access.mjs. Only demo mode may say so;
      // the same JWT check runs everywhere and there is no switch that turns auth off (standards/AUTH.md).
      access_team_domain: host.refine((h) => demo || !isLocalhostHost(h), 'a *.localhost Access team domain is allowed in demo mode only'),
      compatibility_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    domains: z.strictObject({
      zone: host,
      admin: host,
      dev_admin: host.nullable(),
      media: host,
      redirects: z.array(redirect),
    }),
    sites: z
      .array(site)
      .min(1)
      .refine((s) => new Set(s.map((x) => x.code)).size === s.length, 'site codes must be unique'),
    resources: z.strictObject({
      admin_worker: slug,
      site_worker: slug,
      d1: slug,
      r2_media: slug,
      analytics_engine_dataset: code,
    }),
    auth: z.strictObject({
      mode: z.enum(['access', 'passkey']),
      allow_emails: z.array(z.email()).min(1),
      service_token_name: slug,
      roles: z.boolean(),
    }),
    mcp: z.strictObject({
      enabled: z.boolean(),
      server_name: slug,
      path: z.string().regex(/^\/[a-z0-9/_-]*$/),
      daily_edit_cap: z.int().nonnegative(),
      rate_limit_per_minute: posInt,
      list_max: posInt,
      write_tools: z.array(code),
    }),
    collections: z.array(collection).default([]),
    modules,
    publish: z.strictObject({
      mode: z.enum(['live_render']),
      cache_ttl_seconds: posInt,
      purge: z.enum(['tag', 'url']),
    }),
    // notfound_sample_rate: share of site 404s logged to Analytics Engine (never D1); optional, default 0.1.
    visits: z.strictObject({ beacon_sample_rate: fraction, notfound_sample_rate: fraction.default(0.1) }),
    content: z.strictObject({
      kinds_file: z.string().min(1),
      board_stages: z.array(z.string().min(1)).min(1),
    }),
    contacts: z.strictObject({
      channels: z.array(z.string().min(1)).min(1),
      erase_messages: z.boolean(),
    }),
    email: z.strictObject({
      provider: z.string().min(1).nullable(),
      from: z.string().min(1).nullable(),
    }),
    budget: z.strictObject({
      d1_writes_per_day: posInt,
      analytics_rows_per_run: posInt,
      analytics_rows_per_day: posInt,
      warn_at_fraction: fraction,
      /** null = no cron trigger (e.g. Workers Free with no slot left): scheduled publish and nightly jobs are off;
       *  cache purges still go out right after each change. */
      cron: cron.nullable(),
    }),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    const prefixes = new Set<string>();
    c.collections.forEach((col, i) => {
      const at = ['collections', i];
      if (seen.has(col.code)) ctx.addIssue({ code: 'custom', path: [...at, 'code'], message: `collection code ${col.code} is used twice (codes are unique in the project)` });
      seen.add(col.code);
      const site = c.sites.find((s) => s.code === col.site);
      if (!site) ctx.addIssue({ code: 'custom', path: [...at, 'site'], message: `unknown site ${col.site}` });
      if (prefixes.has(`${col.site} ${col.path_prefix}`)) ctx.addIssue({ code: 'custom', path: [...at, 'path_prefix'], message: `path_prefix ${col.path_prefix} is used twice on site ${col.site}` });
      prefixes.add(`${col.site} ${col.path_prefix}`);
      const first = col.path_prefix.split('/')[1] ?? '';
      if (site?.locales.includes(first)) ctx.addIssue({ code: 'custom', path: [...at, 'path_prefix'], message: `path_prefix may not start with the locale code ${first}` });
    });
    if (c.mcp.write_tools.some((t) => /publish|delete/.test(t))) {
      ctx.addIssue({ code: 'custom', path: ['mcp', 'write_tools'], message: 'MCP has no publish or delete tools (standards/MCP.md)' });
    }
  });
}

/** The real schema: refuses a *.localhost Access team domain. */
export const siteConfigSchema = buildSiteConfigSchema(false);
/** Same schema for demo mode (local runs and test fixtures only). */
export const demoSiteConfigSchema = buildSiteConfigSchema(true);

export type SiteConfig = z.infer<typeof siteConfigSchema>;

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export const PLACEHOLDER = 'REPLACE_ME';

/** Paths (like `auth.allow_emails[0]`) of string values that still equal or contain REPLACE_ME. */
export function findPlaceholders(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return value.includes(PLACEHOLDER) ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findPlaceholders(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => findPlaceholders(v, path ? `${path}.${k}` : k));
  }
  return [];
}

/** Parse and validate config text. Without `demo`, any leftover REPLACE_ME is an error. */
export function parseConfig(text: string, opts: { demo?: boolean } = {}): SiteConfig {
  const raw = parseJsonc(text);
  if (!opts.demo) {
    const left = findPlaceholders(raw);
    if (left.length) throw new Error(`config: ${PLACEHOLDER} still set at ${left.join(', ')}`);
  }
  const res = (opts.demo ? demoSiteConfigSchema : siteConfigSchema).safeParse(raw);
  if (!res.success) {
    const lines = res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`config: invalid\n  ${lines.join('\n  ')}`);
  }
  return res.data;
}

/** Read a config file (Node only; the fs import is lazy so Workers can import this module). */
export async function loadConfig(path: string, opts: { demo?: boolean } = {}): Promise<SiteConfig> {
  const { readFile } = await import('node:fs/promises');
  return parseConfig(await readFile(path, 'utf8'), opts);
}
