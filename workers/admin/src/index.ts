import { handle, scheduled, withAdminHeaders, type AdminEnv } from '@tpl/admin-core';

export default {
  async fetch(req: Request, env: AdminEnv, ctx: ExecutionContext): Promise<Response> {
    // API, MCP and /public answers already carry the admin headers; the static app gets them here
    // (its CSP comes from the generated `_headers` file, see tools/security/csp.mjs).
    return (await handle(req, env, ctx)) ?? withAdminHeaders(await env.ASSETS.fetch(req));
  },
  // The one cron trigger (budget.cron): runs every job due at that minute, see packages/admin-core/src/jobs.ts.
  async scheduled(event: ScheduledController, env: AdminEnv, ctx: ExecutionContext): Promise<void> {
    await scheduled(event, env, ctx);
  },
} satisfies ExportedHandler<AdminEnv>;
