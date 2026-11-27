// Who is calling? One place decides, per auth mode. Never throws; any doubt is a refusal.

import { verifyAccess, type AccessAudience, type AccessEnv, type JwksCache } from './access.ts';
import type { Db } from './db.ts';
import { sessionOf } from './session.ts';

export interface IdentityEnv extends AccessEnv {
  AUTH_MODE?: string;
  SESSION_SECRET?: string;
  /** Passkey mode: the credential behind a session is checked for revocation on every gated request. */
  DB?: unknown;
}

export type IdentityResult = { ok: true; identity: string; kind: 'user' | 'service' } | { ok: false; reason: string };

export interface IdentityOptions {
  audience: AccessAudience;
  nowMs?: number;
  jwks?: JwksCache;
}

export async function identify(req: Request, env: IdentityEnv, opts: IdentityOptions): Promise<IdentityResult> {
  const mode = env.AUTH_MODE ?? 'access';
  if (mode === 'access') {
    const r = await verifyAccess(req, env, opts);
    return r.ok ? { ok: true, identity: r.identity, kind: r.kind } : { ok: false, reason: r.reason };
  }
  if (mode === 'passkey') {
    // /mcp in passkey mode needs its own OAuth 2.1 server (standards/MCP.md); until then it is refused.
    if (opts.audience === 'mcp') return { ok: false, reason: 'mcp_not_available' };
    const s = await sessionOf(req, env.SESSION_SECRET, opts.nowMs);
    if (!s) return { ok: false, reason: 'no_session' };
    // Gated requests (/api) read D1 anyway, so one indexed lookup (credential_id is UNIQUE) ends a revoked
    // passkey's sessions at once. Static page loads never reach here and stay at zero D1 queries.
    if (!(await credentialLive(env.DB as Db | undefined, s.c))) return { ok: false, reason: 'credential_revoked' };
    return { ok: true, identity: s.u, kind: 'user' };
  }
  return { ok: false, reason: 'bad_auth_mode' };
}

/** True only when the credential exists and is not revoked; any database doubt is a refusal. */
async function credentialLive(db: Db | undefined, credentialId: string): Promise<boolean> {
  if (!db) return false;
  try {
    const row = await db.prepare('SELECT 1 AS ok FROM passkey_credential WHERE credential_id = ? AND revoked_at_utc IS NULL').bind(credentialId).first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}
