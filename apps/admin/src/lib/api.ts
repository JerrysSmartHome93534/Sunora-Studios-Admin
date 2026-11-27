// The one way the console talks to the Worker: same-origin JSON, typed errors.
//  - 401 (or Access redirecting to its sign-in page) ends the session: every listener is told once, the shell shows "Sign in again".
//  - 409 `stale_row_version` becomes StaleRowVersionError so an editor can offer reload / compare.
//  - Every other non-2xx becomes ApiError(status, code); a fetch that never completes becomes NetworkError.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's short error code, e.g. `not found`, `stale_row_version`. */
    readonly code: string,
    readonly body: unknown = null,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}
export class SessionEndedError extends ApiError {
  constructor(status = 401) {
    super(status, 'unauthorized');
    this.name = 'SessionEndedError';
  }
}
export class StaleRowVersionError extends ApiError {
  constructor(body: unknown = null) {
    super(409, 'stale_row_version', body);
    this.name = 'StaleRowVersionError';
  }
}
export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

export type SessionEndedListener = () => void;
export interface ApiOptions {
  fetch?: typeof fetch;
}
export type Query = Record<string, string | number | boolean | null | undefined>;

export function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}${path.includes('?') ? '&' : '?'}${s}` : path;
}

const errorCode = (body: unknown, fallback: string): string => {
  if (body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string') return (body as { error: string }).error;
  return fallback;
};

export function createApi(opts: ApiOptions = {}) {
  const listeners = new Set<SessionEndedListener>();
  let ended = false;
  const endSession = (): SessionEndedError => {
    if (!ended) {
      ended = true;
      for (const l of listeners) l();
    }
    return new SessionEndedError();
  };

  async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const f = opts.fetch ?? globalThis.fetch.bind(globalThis);
    const headers: Record<string, string> = { accept: 'application/json' };
    const init: RequestInit = { method, headers, credentials: 'same-origin', redirect: 'manual' };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await f(withQuery(path, query), init);
    } catch {
      throw new NetworkError();
    }
    // Access answers an expired session with a redirect to its login page.
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) throw endSession();
    if (res.status === 401) throw endSession();
    let data: unknown = null;
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (res.ok) return data as T;
    if (res.status === 409 && errorCode(data, '') === 'stale_row_version') throw new StaleRowVersionError(data);
    throw new ApiError(res.status, errorCode(data, `http_${res.status}`), data);
  }

  return {
    get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
    patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
    delete: <T>(path: string) => request<T>('DELETE', path),
    /** Be told when the session ends (once). Returns an unsubscribe function. */
    onSessionEnded(listener: SessionEndedListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const api = createApi();
