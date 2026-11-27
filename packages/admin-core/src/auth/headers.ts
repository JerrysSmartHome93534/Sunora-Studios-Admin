// Headers on every admin response (standards/AUTH.md "Always"): security headers and noindex.

import { ADMIN_ROBOTS, SECURITY_HEADERS } from '@tpl/core/csp';

/** JSON/API responses are never rendered: nothing may load from them. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * Copy of the response with the security headers set. Static assets get their real CSP from the generated
 * `_headers` file (tools/security/csp.mjs); an existing Content-Security-Policy is never overwritten.
 */
export function withAdminHeaders(res: Response): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  out.headers.set('X-Robots-Tag', ADMIN_ROBOTS);
  if (!out.headers.has('content-security-policy') && /json/i.test(out.headers.get('content-type') ?? '')) {
    out.headers.set('Content-Security-Policy', API_CSP);
  }
  return out;
}
