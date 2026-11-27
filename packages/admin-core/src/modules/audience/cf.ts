import type { AudienceEnv } from './env.ts';

export type FetchLike = typeof fetch;

/** True when the Cloudflare analytics APIs can be called (token + account id). */
export const hasCf = (env: Pick<AudienceEnv, 'CF_ACCOUNT_ID' | 'CF_ANALYTICS_TOKEN'>): boolean => Boolean(env.CF_ACCOUNT_ID && env.CF_ANALYTICS_TOKEN);

/** Cloudflare GraphQL Analytics API (Web Analytics lives under viewer.accounts). Throws on HTTP or GraphQL errors. */
export async function gql<T>(env: Pick<AudienceEnv, 'CF_ANALYTICS_TOKEN'>, query: string, variables: Record<string, unknown>, f: FetchLike): Promise<T> {
  const res = await f('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] | null };
  if (!res.ok || body.errors?.length) throw new Error(`graphql: ${body.errors?.[0]?.message ?? res.status}`);
  if (!body.data) throw new Error('graphql: empty response');
  return body.data;
}

/** Analytics Engine SQL API. Returns the `data` rows. */
export async function aeSql<T>(env: Pick<AudienceEnv, 'CF_ACCOUNT_ID' | 'CF_ANALYTICS_TOKEN'>, sql: string, f: FetchLike): Promise<T[]> {
  const res = await f(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
    body: sql,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`analytics engine sql ${res.status}: ${text.slice(0, 200)}`);
  return (JSON.parse(text) as { data?: T[] }).data ?? [];
}

export const sqlQuote = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
