import { api, ApiError, SessionEndedError } from '../api.ts';

export interface Overview {
  ok: true;
  generated_at: string;
  needs_attention: {
    new_messages: number;
    failed_purge_jobs: number;
    health_failures: number;
    contact_match_pending: number;
    drafts_awaiting_review: number;
  };
  inbox_7d: { total: number; signups: number; by_day: { date: string; n: number }[] };
  pipeline: Record<string, number>;
  sites: { total: number; healthy: number };
  budget: { configured: boolean; warn: boolean; error: string | null; worst?: { code: string; fraction: number } | null; purge?: { pending: number; failed: number } };
}

class OverviewState {
  data = $state<Overview | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  private inflight: Promise<void> | null = null;

  /** Fetch /api/overview (one call at a time). The header badge and the Overview page share it. */
  load(): Promise<void> {
    this.inflight ??= (async () => {
      this.loading = true;
      this.error = null;
      try {
        this.data = await api.get<Overview>('/api/overview');
      } catch (e) {
        if (!(e instanceof SessionEndedError)) this.error = e instanceof ApiError ? e.code : 'network';
      } finally {
        this.loading = false;
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  get attentionCount(): number {
    const a = this.data?.needs_attention;
    return a ? a.new_messages + a.failed_purge_jobs + a.health_failures + a.contact_match_pending + a.drafts_awaiting_review : 0;
  }
}
export const overview = new OverviewState();
