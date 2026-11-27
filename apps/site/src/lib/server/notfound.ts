// Sampled 404 log: one Analytics Engine data point per sampled not-found request, never D1 (standards/LIMITS.md).
// Layout (packages/admin-core/src/modules/audience/visits.ts, "404 log"):
//   index1 'notfound'; blob1 path (no query, <= 200 chars), blob2 site_code, blob3 referrer host, blob4 is_test '0'|'1'; double1 1

export const NOTFOUND_MAX_PER_WINDOW = 60;
const WINDOW_MS = 10_000;

let windowStart = 0;
let written = 0;

/** Test hook: forget the isolate's window counter. */
export const resetNotFoundWindow = (): void => {
  windowStart = 0;
  written = 0;
};

export const refererHost = (referer: string | null): string => {
  if (!referer) return '';
  try {
    return new URL(referer).hostname.slice(0, 100);
  } catch {
    return '';
  }
};

export interface NotFoundInput {
  path: string;
  siteCode: string;
  referer: string | null;
  isTest: boolean;
}

/**
 * Write one data point for a 404 when the random draw falls under `rate`. At most one per request (the caller calls this
 * once) and at most NOTFOUND_MAX_PER_WINDOW per isolate per window, so a scan cannot flood the dataset.
 * Returns whether a point was written. Never throws: logging must not turn a 404 into a 500.
 */
export function sampleNotFound(dataset: AnalyticsEngineDataset | undefined, rate: number, i: NotFoundInput, random: () => number = Math.random, now: number = Date.now()): boolean {
  if (!dataset || !(rate > 0) || random() >= rate) return false;
  if (now - windowStart > WINDOW_MS) {
    windowStart = now;
    written = 0;
  }
  if (written >= NOTFOUND_MAX_PER_WINDOW) return false;
  written++;
  try {
    dataset.writeDataPoint({
      indexes: ['notfound'],
      blobs: [i.path.split('?')[0]!.slice(0, 200), i.siteCode, refererHost(i.referer), i.isTest ? '1' : '0'],
      doubles: [1],
    });
    return true;
  } catch {
    return false;
  }
}
