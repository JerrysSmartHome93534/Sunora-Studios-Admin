// Test world for the site Worker: the real admin API (publish, menus, snippets...) writes into the D1 stand-in, and the
// site router reads it back. Nothing here is used at runtime.
import { fakeRateLimit } from '@tpl/admin-core/auth/ratelimit';
import { setup } from '../../../../../packages/admin-core/test/content/harness.ts';
import type { SiteEnv } from './env.ts';
import { handleRequest, type Outcome } from './router.ts';
import { resetSiteCache } from './site.ts';
import { resetNotFoundWindow } from './notfound.ts';

export interface Point {
  indexes?: string[];
  blobs?: string[];
  doubles?: number[];
}

export async function world(over: Partial<SiteEnv> = {}) {
  const t = await setup();
  resetSiteCache();
  resetNotFoundWindow();
  const points: Point[] = [];
  const writes: string[] = [];
  const raw = t.env.DB as unknown as D1Database;
  // Watch the statements the site sends: a 404 must never write to D1.
  const db = new Proxy(raw, {
    get(target, prop, recv) {
      if (prop === 'prepare') {
        return (q: string) => {
          if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(q)) writes.push(q);
          return target.prepare(q);
        };
      }
      return Reflect.get(target, prop, recv);
    },
  });
  const env: SiteEnv = {
    DB: db,
    MEDIA_HOST: 'media.example.test',
    VERSION: '9.9.9',
    TEMPLATE_VERSION: '9.0.0',
    PROJECT_NAME: 'Demo',
    RATE_SALT: 'test-salt',
    FORMS: fakeRateLimit(3),
    SEARCH: fakeRateLimit(4),
    VISITS: { writeDataPoint: (p: Point) => void points.push(p) } as unknown as AnalyticsEngineDataset,
    NOTFOUND_SAMPLE_RATE: '1',
    ...over,
  };
  const req = (path: string, init: RequestInit = {}, host = 'main.localhost') => new Request(`http://${host}${path}`, init);
  const get = (path: string, host = 'main.localhost', init: RequestInit = {}, deps = {}): Promise<Outcome> => handleRequest(req(path, init, host), env, deps);
  const launch = (code = 'main') => {
    t.sql.prepare('UPDATE site_catalog SET is_launched = 1 WHERE site_code = ?').run(code);
    resetSiteCache();
  };
  const publish = async (kind: string, title: string, extra: Record<string, unknown> = {}) => {
    const it = await t.create(kind, title, extra);
    const r = await t.publish(it);
    if (r.status !== 200) throw new Error(`publish ${title}: ${JSON.stringify(r.body)}`);
    return r.body.item as Awaited<ReturnType<typeof t.get>>;
  };
  return { t, env, req, get, launch, publish, points, writes };
}

export type World = Awaited<ReturnType<typeof world>>;

/** The page a request produced (fails the test when the answer was not an HTML page). */
export function pageOf(o: Outcome) {
  if (o.kind !== 'page') throw new Error(`expected a page, got a ${o.kind} (${(o as { response: Response }).response.status})`);
  return o;
}

export const respOf = (o: Outcome): Response => {
  if (o.kind !== 'response') throw new Error('expected a response, got a page');
  return o.response;
};

/** Cache tags of an outcome, from its Cache-Tag header (both kinds carry one when cacheable). */
export const tagsOf = (o: Outcome): string[] => {
  const h = o.kind === 'page' ? o.headers : o.response.headers;
  return (h.get('cache-tag') ?? '').split(',').filter(Boolean);
};

/** Minimal XML well-formedness check: tags nest and close, one root. Returns the element names in document order. */
export function xmlElements(xml: string): string[] {
  const body = xml.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const stack: string[] = [];
  const seen: string[] = [];
  let roots = 0;
  for (const m of body.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (close) {
      if (stack.pop() !== name) throw new Error(`mismatched </${name}>`);
    } else {
      if (!stack.length) roots++;
      seen.push(name!);
      if (!self) stack.push(name!);
    }
  }
  if (stack.length) throw new Error(`unclosed <${stack.pop()}>`);
  if (roots !== 1) throw new Error(`expected one root, got ${roots}`);
  return seen;
}
