/**
 * In-memory R2 bucket for tests (ported from website_armando_rivera/database/test-r2.ts).
 * `failPutAfter = n`: the next n puts succeed, every put after that throws.
 */
export function memoryBucket() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string | undefined; uploaded: Date }>();
  const toBytes = async (value: Blob | ArrayBuffer | Uint8Array | string): Promise<Uint8Array> =>
    value instanceof Blob
      ? new Uint8Array(await value.arrayBuffer())
      : typeof value === 'string'
        ? new TextEncoder().encode(value)
        : value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : new Uint8Array(value);
  const head = (key: string) => {
    const o = objects.get(key);
    return o ? { key, size: o.bytes.length, httpEtag: `"etag-${o.bytes.length}"`, httpMetadata: { contentType: o.contentType }, uploaded: o.uploaded } : null;
  };
  const bucket = {
    objects,
    failPutAfter: Infinity,
    async put(key: string, value: Blob | ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }) {
      if (bucket.failPutAfter-- <= 0) throw new Error('R2 put failed (injected)');
      objects.set(key, { bytes: await toBytes(value), contentType: options?.httpMetadata?.contentType, uploaded: new Date() });
      return head(key);
    },
    async head(key: string) {
      return head(key);
    },
    async get(key: string) {
      const o = objects.get(key);
      return o ? { ...head(key)!, body: new Blob([o.bytes as Uint8Array<ArrayBuffer>]).stream(), arrayBuffer: async () => o.bytes.slice().buffer } : null;
    },
    async delete(keys: string | string[]) {
      for (const k of [keys].flat()) objects.delete(k);
    },
    /** Like R2: keys in lexical order, at most `limit` (default 1000) per page, `cursor` continues. */
    async list(options?: { prefix?: string; limit?: number; cursor?: string }) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(options?.prefix ?? '')).sort();
      const start = options?.cursor ? Number(options.cursor) : 0;
      const limit = Math.min(options?.limit ?? 1000, 1000);
      const page = keys.slice(start, start + limit);
      const truncated = start + limit < keys.length;
      return { objects: page.map((key) => head(key)!), truncated, ...(truncated ? { cursor: String(start + limit) } : {}), delimitedPrefixes: [] as string[] };
    },
  };
  return bucket;
}
