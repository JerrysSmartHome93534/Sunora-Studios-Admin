// Autosave scheduling: at most one save every `intervalMs` (10 s) while the form is dirty, plus an immediate flush on
// blur / leaving the page. "Dirty" compares the canonical payload with the last one the server accepted, so an
// unchanged payload never sends anything. One save in flight at a time; a change during a save is saved after it.
// Pure: the clock and timers are injected, so tests drive it with fake time.
import { canon } from './canon.ts';

export interface AutosaveDeps<P> {
  /** The payload the form would send now. */
  payload: () => P;
  /** Send it. Throwing marks the save failed (the next change or flush tries again). */
  save: (p: P) => Promise<void>;
  intervalMs?: number;
  /** Quiet time after the last keystroke before a save may start (still respecting the interval). */
  debounceMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  onState?: (s: AutosaveState) => void;
}

export type AutosaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'paused';

export class Autosaver<P> {
  private baseline = '';
  private lastStart = -Infinity;
  private timer: unknown = null;
  private inflight: Promise<void> | null = null;
  private again = false;
  private paused = false;
  state: AutosaveState = 'saved';
  readonly intervalMs: number;
  private readonly debounceMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(private readonly d: AutosaveDeps<P>) {
    this.intervalMs = d.intervalMs ?? 10_000;
    this.debounceMs = d.debounceMs ?? 1_500;
    this.now = d.now ?? (() => Date.now());
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  private set(s: AutosaveState): void {
    if (this.state === s) return;
    this.state = s;
    this.d.onState?.(s);
  }

  /** The payload now matches the server (after load, reload or a manual save). */
  reset(payload: P = this.d.payload()): void {
    this.baseline = canon(payload);
    this.cancel();
    this.paused = false;
    this.set('saved');
  }

  get dirty(): boolean {
    return canon(this.d.payload()) !== this.baseline;
  }

  /** Delay before the next save may start. */
  delay(): number {
    return Math.max(this.debounceMs, this.lastStart + this.intervalMs - this.now());
  }

  /** Call on every edit. Schedules a save; never more often than intervalMs. */
  changed(): void {
    if (this.paused) return;
    if (!this.dirty) {
      this.cancel();
      if (!this.inflight) this.set('saved');
      return;
    }
    this.set('dirty');
    this.cancel();
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.run();
    }, this.delay());
  }

  /** Save now if dirty (blur, leaving the page, before Publish). Resolves when the server answered. */
  async flush(): Promise<void> {
    this.cancel();
    if (this.inflight) await this.inflight;
    if (!this.paused && this.dirty) await this.run();
  }

  /** Stop saving (a conflict is open) until reset(). */
  pause(): void {
    this.cancel();
    this.paused = true;
    this.set('paused');
  }

  cancel(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private async run(): Promise<void> {
    if (this.paused) return;
    if (this.inflight) {
      this.again = true;
      return this.inflight;
    }
    const p = this.d.payload();
    const c = canon(p);
    if (c === this.baseline) {
      this.set('saved');
      return;
    }
    this.lastStart = this.now();
    this.set('saving');
    this.inflight = (async () => {
      try {
        await this.d.save(p);
        this.baseline = c;
        if (!this.paused) this.set(this.dirty ? 'dirty' : 'saved');
      } catch {
        if (!this.paused) this.set('error');
      } finally {
        this.inflight = null;
      }
    })();
    await this.inflight;
    if (this.again) {
      this.again = false;
      this.changed();
    }
  }
}
