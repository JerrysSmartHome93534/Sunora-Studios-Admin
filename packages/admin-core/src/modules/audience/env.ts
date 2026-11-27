import type { AdminEnv } from '../../env.ts';

/** Kept for call sites; the env is the single AdminEnv (see ../../env.ts for every var and secret). */
export type AudienceEnv = AdminEnv;

export const intVar = (v: string | undefined, dflt: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
};
