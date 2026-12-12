// Appearance: each person's own admin look (View panel). Saved per person on the server (/api/me/preferences);
// a copy in localStorage paints the right look before the server answers. Text size is per browser only.
// The choice becomes CSS custom properties on <html> (themeVars, packages/core/src/appearance.ts) plus data-theme.
import { DEFAULT_PREFS, THEME_VAR_NAMES, TEXT_SIZES, msUntilNextFlip, readPrefs, resolveMode, themeVars, type Prefs, type Resolved } from '@tpl/core/appearance';
import { api } from '#lib/api.ts';

export type Theme = Resolved;
const CACHE = 'admin-appearance';
const LEGACY = 'admin-theme';
const SIZE = 'admin-text-size';

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, v: string): void {
    try {
      localStorage.setItem(key, v);
    } catch {
      /* private window: the choice still applies for this visit */
    }
  },
};
const systemDark = (): boolean => {
  try {
    return matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
};
export const isTextSize = (n: number): n is (typeof TEXT_SIZES)[number] => (TEXT_SIZES as readonly number[]).includes(n);

class ThemeState {
  prefs = $state<Prefs>({ ...DEFAULT_PREFS });
  /** Server row version; null until the person first saves. */
  rowVersion = $state<number | null>(null);
  textSize = $state<number>(100);
  /** What is on screen right now. */
  effective = $state<Theme>('light');
  /** Bumps on every applied change, so charts re-read colours that are not light/dark flips (accent, contrast). */
  revision = $state(0);
  private timer: ReturnType<typeof setTimeout> | undefined;

  init(): void {
    const cached = store.get(CACHE);
    if (cached) {
      try {
        this.prefs = readPrefs(JSON.parse(cached));
      } catch {
        /* unreadable cache: defaults */
      }
    } else {
      const legacy = store.get(LEGACY);
      if (legacy === 'light' || legacy === 'dark') this.prefs = { ...DEFAULT_PREFS, mode: legacy };
    }
    const size = Number(store.get(SIZE));
    if (isTextSize(size)) this.textSize = size;
    this.apply();
    try {
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.apply());
    } catch {
      /* no matchMedia: stay as is */
    }
  }

  /** Read the saved choice from the server (after the session is known). A failure keeps the cached look. */
  async load(): Promise<void> {
    try {
      const r = await api.get<{ prefs: unknown; row_version: number | null }>('/api/me/preferences');
      this.prefs = readPrefs(r.prefs);
      this.rowVersion = r.row_version;
      store.set(CACHE, JSON.stringify(this.prefs));
      this.apply();
    } catch {
      /* offline or signed out: the cached look stays */
    }
  }

  /** Save and apply. On a stale version (another tab saved) re-read the version once and save again. */
  async save(next: Prefs, textSize = this.textSize): Promise<boolean> {
    this.prefs = readPrefs(next);
    this.textSize = isTextSize(textSize) ? textSize : 100;
    store.set(CACHE, JSON.stringify(this.prefs));
    store.set(SIZE, String(this.textSize));
    this.apply();
    const send = () => api.put<{ prefs: unknown; row_version: number }>('/api/me/preferences', { prefs: this.prefs, row_version: this.rowVersion });
    try {
      let r;
      try {
        r = await send();
      } catch (e) {
        if ((e as { status?: number }).status !== 409) throw e;
        const fresh = await api.get<{ row_version: number | null }>('/api/me/preferences');
        this.rowVersion = fresh.row_version;
        r = await send();
      }
      this.rowVersion = r.row_version;
      return true;
    } catch {
      return false;
    }
  }

  private apply(): void {
    const root = document.documentElement;
    this.effective = resolveMode(this.prefs, new Date().getHours(), systemDark());
    root.dataset.theme = this.effective;
    for (const name of THEME_VAR_NAMES) root.style.removeProperty(name);
    for (const [k, v] of Object.entries(themeVars(this.prefs, this.effective))) root.style.setProperty(k, v);
    root.style.fontSize = this.textSize === 100 ? '' : `${(parseFloat(getComputedStyle(root).getPropertyValue('--fs-root')) * this.textSize) / 100}px`;
    root.dataset.contrast = this.prefs.high_contrast ? 'high' : 'normal';
    clearTimeout(this.timer);
    if (this.prefs.mode === 'schedule') this.timer = setTimeout(() => this.apply(), msUntilNextFlip(this.prefs, new Date()) + 1000);
    this.revision++;
  }

  /** The header's sun/moon button: switch to the other look and remember it. */
  toggle(): void {
    void this.save({ ...this.prefs, mode: this.effective === 'dark' ? 'light' : 'dark' });
  }
}
export const theme = new ThemeState();
