import { describe, expect, it } from 'vitest';
import {
  ADMIN_ROBOTS,
  SECURITY_HEADERS,
  adminAssetHeaders,
  buildAdminCsp,
  buildSiteCsp,
  cleanScriptOrigins,
  headersFile,
  htmlScriptHashes,
  inlineScripts,
  scriptHash,
} from '../src/csp.ts';

const INDEX = `<!doctype html><html><head><script src="/a.js"></script><script type="application/json">{"x":1}</script></head>
<body><div style="display: contents"><script>
  { const x = 1; import("/_app/start.js"); }
</script></div><script type="module">import "/m.js";</script></body></html>`;

describe('inline script hashing', () => {
  it('finds executable inline scripts only', () => {
    expect(inlineScripts(INDEX)).toEqual(['\n  { const x = 1; import("/_app/start.js"); }\n', 'import "/m.js";']);
  });
  it('hashes match what a browser computes (sha256 of the exact text, base64)', async () => {
    expect(await scriptHash('abc')).toBe('sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
    const hashes = await htmlScriptHashes(INDEX);
    expect(hashes).toHaveLength(2);
    expect(hashes).toEqual([...hashes].sort());
    expect(hashes.every((h) => /^sha256-[A-Za-z0-9+/]{43}=$/.test(h))).toBe(true);
  });
});

describe('admin CSP', () => {
  it('snapshot', async () => {
    expect(buildAdminCsp({ mediaHost: 'media.example.com', scriptHashes: ['sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='] })).toMatchInlineSnapshot(
      `"default-src 'self'; script-src 'self' 'sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: https://media.example.com; font-src 'self'; media-src 'self' blob: https://media.example.com; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"`,
    );
  });
  it('never allows eval, inline script or a wildcard; drops malformed hashes; refuses a bad media host', () => {
    const csp = buildAdminCsp({ mediaHost: 'media.example.com', scriptHashes: ['sha256-bad', "x' 'unsafe-inline'"] });
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline|\*|sha256-bad/);
    expect(() => buildAdminCsp({ mediaHost: "x.com; script-src *", scriptHashes: [] })).toThrow();
    expect(() => buildAdminCsp({ mediaHost: 'https://media.example.com', scriptHashes: [] })).toThrow();
  });
});

describe('site CSP', () => {
  it('snapshot with an allow-listed origin and a hash', () => {
    expect(
      buildSiteCsp({ mediaHost: 'media.example.com', scriptOrigins: ['https://plausible.io', 'https://cdn.example.com:8443'], scriptHashes: ['sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='] }),
    ).toMatchInlineSnapshot(
      `"default-src 'self'; script-src 'self' https://cdn.example.com:8443 https://plausible.io 'sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: https://media.example.com; font-src 'self'; media-src 'self' https://media.example.com; connect-src 'self'; frame-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"`,
    );
  });
  it('snapshot with no injected scripts and Web Analytics on', () => {
    expect(buildSiteCsp({ mediaHost: 'media.example.com', scriptOrigins: [], webAnalytics: true })).toMatchInlineSnapshot(
      `"default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: https://media.example.com; font-src 'self'; media-src 'self' https://media.example.com; connect-src 'self' https://cloudflareinsights.com; frame-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"`,
    );
  });
  it('only bare https origins from the allow-list make it in; nothing widens the policy', () => {
    const bad = ['http://plain.example', 'https://x.example/path', 'https://*.example.com', '*', "https://a.example 'unsafe-inline'", 'https://u:p@h.example', 'https://a.example;script-src *', ''];
    expect(cleanScriptOrigins([...bad, 'https://ok.example'])).toEqual(['https://ok.example']);
    const csp = buildSiteCsp({ mediaHost: 'media.example.com', scriptOrigins: bad });
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
  });
  it('turnstile opens exactly the three Cloudflare allowances the widget needs, and only when asked', () => {
    const on = buildSiteCsp({ mediaHost: 'media.example.com', scriptOrigins: [], turnstile: true });
    expect(on).toContain("script-src 'self' https://challenges.cloudflare.com;");
    expect(on).toContain("connect-src 'self' https://challenges.cloudflare.com;");
    expect(on).toContain('frame-src https://challenges.cloudflare.com;');
    const off = buildSiteCsp({ mediaHost: 'media.example.com', scriptOrigins: [] });
    expect(off).not.toContain('challenges.cloudflare.com');
    expect(off).toContain("frame-src 'none'");
  });
  it('is the same for any ordering and duplicates of the allow-list', () => {
    const a = buildSiteCsp({ mediaHost: 'm.example.com', scriptOrigins: ['https://b.example', 'https://a.example', 'https://a.example'] });
    const b = buildSiteCsp({ mediaHost: 'm.example.com', scriptOrigins: ['https://a.example', 'https://b.example'] });
    expect(a).toBe(b);
  });
});

describe('security headers', () => {
  it('snapshot', () => {
    expect(SECURITY_HEADERS).toMatchInlineSnapshot(`
      {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
        "X-Content-Type-Options": "nosniff",
      }
    `);
  });
  it('the _headers file has one rule with every header, admin noindex included', () => {
    const text = headersFile(adminAssetHeaders("default-src 'self'"));
    expect(text.split('\n')[0]).toBe('/*');
    expect(text).toContain(`  X-Robots-Tag: ${ADMIN_ROBOTS}`);
    expect(text).toContain("  Content-Security-Policy: default-src 'self'");
    expect(text).toContain('  Strict-Transport-Security: max-age=31536000; includeSubDomains');
  });
});
