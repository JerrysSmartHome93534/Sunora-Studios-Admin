import type { AdminEnv } from './env.ts';

/**
 * A module inspects the request and returns a Response to claim it, or null to pass it to the next module.
 * `actor` is the verified identity (email, or `service:<name>`) for /api and /mcp requests; it goes into
 * `modified_by` and the audit log on every write. It is null only on /public/* routes, which carry no identity.
 */
export type AdminModule = (
  req: Request,
  env: AdminEnv,
  ctx: ExecutionContext,
  actor: string | null,
) => Promise<Response | null> | Response | null;

export async function runChain(
  chain: readonly AdminModule[],
  req: Request,
  env: AdminEnv,
  ctx: ExecutionContext,
  actor: string | null = null,
): Promise<Response | null> {
  for (const mod of chain) {
    const res = await mod(req, env, ctx, actor);
    if (res) return res;
  }
  return null;
}
