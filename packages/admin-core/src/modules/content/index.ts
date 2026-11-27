import { ENTRY_FIELD_MENU, KINDS } from '@tpl/core/kinds';
import type { AdminModule } from '../../modules.ts';
import { boardModule } from './board.ts';
import type { ContentEnv } from './env.ts';
import { exportModule } from './export.ts';
import { itemsModule } from './items.ts';
import { menusModule } from './menus.ts';
import { previewModule } from './preview.ts';
import { processPurgeJobs, purgeModule } from './purge.ts';
import { redirectsModule } from './redirects.ts';
import { revisionsModule } from './revisions.ts';
import { searchModule } from './search.ts';
import { settingsModule } from './settings.ts';
import { snippetsModule } from './snippets.ts';
import { authorsModule, tagsModule } from './taxonomy.ts';
import { translationsModule } from './translations.ts';
import { trashModule } from './trash.ts';
import { publishModule, runScheduled } from './publish.ts';
import { collectionInfo, listCollections } from './model.ts';
import { mod, ok, requireSite, type ContentDeps } from './util.ts';

export type { ContentEnv } from './env.ts';
export type { ContentDeps, NotFoundSource } from './util.ts';
export { processPurgeJobs } from './purge.ts';
export { runScheduled } from './publish.ts';

/** GET /api/kinds: the kind specs (fields with help text, blocks, parents) and the entry field menu the editor builds its forms from. */
const kindsModule = (deps: ContentDeps) => mod('kinds', async (c, segs) => (segs.length === 0 && c.req.method === 'GET' ? ok({ kinds: Object.values(KINDS), entry_fields: Object.values(ENTRY_FIELD_MENU) }) : null), deps);

/**
 * GET /api/collections[?site=]: the collections from the table (config-only: there is no create, edit or delete here;
 * change site.config.jsonc and run config-apply). Each with its live entry count per locale.
 */
const collectionsModule = (deps: ContentDeps) =>
  mod(
    'collections',
    async (c, segs) => {
      if (segs.length || c.req.method !== 'GET') return null;
      let siteKey: number | null = null;
      if (c.url.searchParams.get('site')) {
        const s = await requireSite(c, c.url.searchParams.get('site'));
        if (s instanceof Response) return s;
        siteKey = s.site_key;
      }
      const rows = await listCollections(c.db, siteKey);
      const counts = (await c.db.prepare('SELECT collection_key AS k, locale_code AS l, count(*) AS n FROM content_item WHERE collection_key IS NOT NULL AND deleted_at_utc IS NULL GROUP BY 1, 2').all<{ k: number; l: string; n: number }>()).results;
      return ok({ collections: rows.map((r) => ({ ...collectionInfo(r), entries: Object.fromEntries(counts.filter((x) => x.k === r.collection_key).map((x) => [x.l, x.n])) })) });
    },
    deps,
  );

/** All content modules in routing order. `deps` injects the clock, the 404 source and fetch (tests, and the site's wiring). */
export function createContentModules(deps: ContentDeps = {}): readonly AdminModule[] {
  return [
    itemsModule(deps),
    publishModule(deps),
    trashModule(deps),
    revisionsModule(deps),
    previewModule(deps),
    translationsModule(deps),
    tagsModule(deps),
    authorsModule(deps),
    menusModule(deps),
    snippetsModule(deps),
    settingsModule(deps),
    redirectsModule(deps),
    boardModule(deps),
    searchModule(deps),
    exportModule(deps),
    kindsModule(deps),
    collectionsModule(deps),
    purgeModule(),
  ];
}

/** Phase F content worker registers its modules here, in routing order. */
export const contentModules: readonly AdminModule[] = createContentModules();

/**
 * Cron jobs this group provides. The cron dispatcher (ops module) runs them; nothing here schedules itself.
 * `scheduled_publish`: due publish and unpublish. `purge`: send pending cache purges to the zone API.
 */
export const contentJobs = [
  { code: 'scheduled_publish', run: (env: ContentEnv, now: Date) => runScheduled(env, now) },
  { code: 'cache_purge', run: (env: ContentEnv, now: Date, fetchImpl?: typeof fetch) => processPurgeJobs(env, fetchImpl, now) },
] as const;
