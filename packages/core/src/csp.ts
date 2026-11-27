// Content-Security-Policy and security headers for the admin console and the public sites (standards/AUTH.md).
// Pure functions, no Node APIs: used at runtime by the Workers and at build time by tools/security/csp.mjs.

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** Same shape the database enforces on `code_injection_script_origins`: bare https origin, no path, no wildcard. */
const SCRIPT_ORIGIN = /^https:\/\/[a-z0-9][a-z0-9.:-]*$/;
const HASH = /^sha256-[A-Za-z0-9+/]{43}=$/;

const b64 = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

/** CSP hash token for one inline script body, e.g. `sha256-AbC...=` (quotes are added when the policy is built). */
export async function scriptHash(body: string): Promise<string> {
  return `sha256-${b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))))}`;
}

const EXECUTABLE = /^(|module|text\/javascript|application\/javascript)$/i;

/** Bodies of the executable inline `<script>` elements of an HTML document (external `src` scripts and data blocks excluded). */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? '';
    if (!EXECUTABLE.test(type)) continue;
    if ((m[2] ?? '').length > 0) out.push(m[2] ?? '');
  }
  return out;
}

/** Hash tokens of every executable inline script in the document, sorted and de-duplicated. */
export async function htmlScriptHashes(html: string): Promise<string[]> {
  return [...new Set(await Promise.all(inlineScripts(html).map(scriptHash)))].sort();
}

function mediaOrigin(mediaHost: string): string {
  if (!HOST.test(mediaHost)) throw new Error('csp: media host is not a lowercase hostname');
  return `https://${mediaHost}`;
}

const cleanHashes = (hashes: readonly string[]): string[] => [...new Set(hashes.filter((h) => HASH.test(h)))].sort().map((h) => `'${h}'`);

/** Valid, de-duplicated, sorted script origins. Anything else is dropped: the policy is never widened by bad input. */
export const cleanScriptOrigins = (origins: readonly string[]): string[] => [...new Set(origins.filter((o) => SCRIPT_ORIGIN.test(o)))].sort();

const join = (directives: Array<[string, string[]]>): string => directives.map(([k, v]) => [k, ...v].join(' ')).join('; ');

export interface AdminCspInput {
  /** Host serving R2 media (config `domains.media`). */
  mediaHost: string;
  /** `sha256-...` hashes of the inline scripts in the built admin index.html (see htmlScriptHashes). */
  scriptHashes: readonly string[];
}

/**
 * Admin console policy. Scripts: own files plus the exact inline bootstrap SvelteKit writes into index.html.
 * `style-src-attr 'unsafe-inline'` is needed because SvelteKit wraps the app in `<div style="display: contents">`
 * and Svelte templates carry static `style="..."` attributes; style ELEMENTS stay limited to own files
 * (Tailwind compiles to a stylesheet), so there is no 'unsafe-inline' for `<style>` blocks. No eval.
 * The preview iframe uses srcdoc, which inherits this policy; `blob:` covers browser-made image variants.
 */
export function buildAdminCsp(i: AdminCspInput): string {
  const media = mediaOrigin(i.mediaHost);
  return join([
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", ...cleanHashes(i.scriptHashes)]],
    ['style-src', ["'self'"]],
    ['style-src-attr', ["'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', media]],
    ['font-src', ["'self'"]],
    ['media-src', ["'self'", 'blob:', media]],
    ['connect-src', ["'self'"]],
    ['frame-src', ["'self'", 'blob:']],
    ['object-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ]);
}

export interface SiteCspInput {
  mediaHost: string;
  /** `code_injection_script_origins` from site_setting (bare https origins). Invalid entries are ignored. */
  scriptOrigins: readonly string[];
  /** Hashes of inline scripts the site itself renders (for example JSON-LD is data, not script, so usually none). */
  scriptHashes?: readonly string[];
  /** Cloudflare Web Analytics beacon (static.cloudflareinsights.com) when the site has an RUM tag. */
  webAnalytics?: boolean;
  /** The page holds a form with the Turnstile widget (challenges.cloudflare.com script, frame and check). */
  turnstile?: boolean;
}

/** Public site policy. Injected `<script src>` must come from the site's allow-list; inline injection is not offered. */
export function buildSiteCsp(i: SiteCspInput): string {
  const media = mediaOrigin(i.mediaHost);
  const rum = i.webAnalytics ? ['https://static.cloudflareinsights.com'] : [];
  const ts = i.turnstile ? ['https://challenges.cloudflare.com'] : [];
  return join([
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", ...cleanScriptOrigins(i.scriptOrigins), ...rum, ...ts, ...cleanHashes(i.scriptHashes ?? [])]],
    ['style-src', ["'self'"]],
    ['style-src-attr', ["'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', media]],
    ['font-src', ["'self'"]],
    ['media-src', ["'self'", media]],
    ['connect-src', ["'self'", ...(i.webAnalytics ? ['https://cloudflareinsights.com'] : []), ...ts]],
    ['frame-src', i.turnstile ? ts : ["'none'"]],
    ['object-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ]);
}

/** Headers every response of the admin and the sites carries. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Admin hosts are never indexed (standards/AUTH.md). */
export const ADMIN_ROBOTS = 'noindex, nofollow';
/** Policy for responses that are data (XML, JSON, plain text): nothing may load or run. */
export const DATA_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
export const ROBOTS_DISALLOW_ALL = 'User-agent: *\nDisallow: /\n';

/** Headers for static admin assets: security headers, noindex and the admin CSP. */
export function adminAssetHeaders(csp: string): Record<string, string> {
  return { ...SECURITY_HEADERS, 'X-Robots-Tag': ADMIN_ROBOTS, 'Content-Security-Policy': csp };
}

/** Text of a Workers Static Assets `_headers` file with one rule for every path. */
export function headersFile(headers: Readonly<Record<string, string>>): string {
  return ['/*', ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)].join('\n') + '\n';
}
