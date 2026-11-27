import type { CollectionInfo } from '@tpl/core/collections';
import { api, ApiError, SessionEndedError } from '../api.ts';

export interface SessionSite {
  site_code: string;
  host: string | null;
  locales: string[];
  default_locale: string | null;
}
export interface SessionData {
  ok: true;
  actor: string;
  version: string;
  template_version?: string | null;
  cron?: string | null;
  project_name: string;
  auth_mode: 'access' | 'passkey';
  demo: boolean;
  /** R2 custom domain for media URLs; null = serve media through /api/media/:id/file (demo, local). */
  media_host: string | null;
  sites: SessionSite[];
  /** Config collections (one Entries screen each). */
  collections: CollectionInfo[];
  modules: Record<string, boolean>;
}

class SessionState {
  data = $state<SessionData | null>(null);
  loading = $state(true);
  /** A load failure other than an ended session (that has its own banner). */
  error = $state<string | null>(null);
  /** True after any call got 401: the shell shows "Sign in again". */
  ended = $state(false);

  constructor() {
    api.onSessionEnded(() => (this.ended = true));
  }

  async load(): Promise<void> {
    this.loading = true;
    this.error = null;
    try {
      this.data = await api.get<SessionData>('/api/session');
    } catch (e) {
      if (!(e instanceof SessionEndedError)) this.error = e instanceof ApiError ? e.code : 'network';
    } finally {
      this.loading = false;
    }
  }
}
export const session = new SessionState();
