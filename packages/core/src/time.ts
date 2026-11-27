/** Timestamps are stored as UTC ISO-8601 strings; the project timezone is display only. */
export const nowIso = (): string => new Date().toISOString();

/** UTC day key, YYYY-MM-DD (day boundary for budgets and rollups). */
export const utcDay = (d: Date = new Date()): string => d.toISOString().slice(0, 10);
