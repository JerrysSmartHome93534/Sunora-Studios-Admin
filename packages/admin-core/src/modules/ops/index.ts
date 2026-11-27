import type { AdminModule } from '../../modules.ts';
import { audit } from './audit.ts';
import { budget } from './budget.ts';
import { dataHealth } from './dataHealth.ts';
import { jobs } from './jobs.ts';
import { mcpUsage } from './mcpUsage.ts';
import { overview } from './overview.ts';
import { releases } from './releases.ts';
import { session } from './session.ts';
import { preferences } from './preferences.ts';
import { settings } from './settings.ts';
import { sites } from './sites.ts';

export { registerJob, registerBuiltinJobs, scheduled, runDueJobs, type JobContext, type JobFn, type JobWhen } from './jobs.ts';
export type { OpsEnv } from './env.ts';

/** Ops modules in routing order. Wire `scheduled` (from here) to the Worker's single cron trigger. */
export const opsModules: readonly AdminModule[] = [session, preferences, overview, sites, settings, audit, releases, dataHealth, budget, mcpUsage, jobs];
