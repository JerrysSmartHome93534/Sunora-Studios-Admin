import { json } from '@tpl/core/http';
import type { AdminModule } from './modules.ts';

/**
 * GET /public/health -> {ok:true, version}. Open: no identity, no data access.
 * GET /api/health -> same plus the verified actor (the Worker only gets here with a valid identity).
 */
export const health: AdminModule = (req, env, _ctx, actor) => {
  const { pathname } = new URL(req.url);
  if (pathname !== '/api/health' && pathname !== '/public/health') return null;
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({ ok: false, error: 'method not allowed' }, { status: 405 });
  return json(pathname === '/api/health' ? { ok: true, version: env.VERSION, actor } : { ok: true, version: env.VERSION });
};
