import type { AdminEnv } from '../../env.ts';

/** Kept for call sites; the env is the single AdminEnv (see ../../env.ts for every var and secret). */
export type OpsEnv = AdminEnv;

export const DEFAULT_WARN_AT = 0.7;
export const DEFAULT_D1_WRITES_PER_DAY = 50000;

export function warnAt(env: OpsEnv): number {
  const n = Number(env.BUDGET_WARN_AT);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : DEFAULT_WARN_AT;
}
export function writesPerDay(env: OpsEnv): number {
  const n = Number(env.BUDGET_D1_WRITES_PER_DAY);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_D1_WRITES_PER_DAY;
}
