import { ApiError, SessionEndedError } from '../api.ts';

/**
 * One loadable value for a dashboard panel: data, loading, error. Each panel owns one, so a failing source never blanks
 * the page. Calls overlap safely: only the newest call may write (a slow answer to an old range is dropped).
 * The old data stays while a reload runs, so a chart keeps its frame.
 */
export class Resource<T, A = void> {
  data = $state<T | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  /** When the current `data` arrived (ISO), for "as of" lines. */
  loadedAt = $state<string | null>(null);
  private seq = 0;

  constructor(private readonly fetcher: (arg: A) => Promise<T>) {}

  async load(arg: A): Promise<void> {
    const id = ++this.seq;
    this.loading = true;
    this.error = null;
    try {
      const d = await this.fetcher(arg);
      if (id !== this.seq) return;
      this.data = d;
      this.loadedAt = new Date().toISOString();
    } catch (e) {
      if (e instanceof SessionEndedError) return; // the shell shows "Sign in again"
      if (id === this.seq) this.error = e instanceof ApiError ? e.code : 'network';
    } finally {
      if (id === this.seq) this.loading = false;
    }
  }
}
