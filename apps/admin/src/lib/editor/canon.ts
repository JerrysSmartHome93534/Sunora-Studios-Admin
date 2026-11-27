/** Stable JSON (sorted keys), the same rule the API uses to decide whether a save changes anything. */
export function canon(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x !== null && typeof x === 'object') return Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, val]) => val !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, val]) => [k, walk(val)]));
    return x;
  };
  return JSON.stringify(walk(v));
}
