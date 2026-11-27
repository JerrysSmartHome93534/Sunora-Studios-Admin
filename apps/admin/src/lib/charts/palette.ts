// Chart colours come from the brand tokens (@tpl/theme/tokens.css, mapped in app.css). Canvas cannot use var(), so the
// values are read from the live CSS at mount and again on every light/dark change.
export interface Palette {
  /** Categorical hues in fixed order (--chart-1 ..): a series keeps its slot, never cycled. */
  series: string[];
  grid: string;
  text: string;
  strong: string;
  surface: string;
  surfaceMuted: string;
  muted: string;
  border: string;
  ok: string;
  warn: string;
  danger: string;
  /** Sequential ramp for heatmaps: low (quiet) to high. */
  seqLow: string;
  seqHigh: string;
  font: string;
}

export const FALLBACK: Palette = {
  series: ['#1E3B2C', '#7BB38F', '#2C5F78', '#E3B75A', '#C4586C', '#96412E'],
  grid: 'rgba(16,19,16,.08)',
  text: '#6F766F',
  strong: '#101310',
  surface: '#FFFFFF',
  surfaceMuted: '#F7F4EC',
  muted: '#646B64',
  border: '#E6E5E0',
  ok: '#2A6B45',
  warn: '#7E4F0A',
  danger: '#C2402A',
  seqLow: '#F7F4EC',
  seqHigh: '#1E3B2C',
  font: 'system-ui, sans-serif',
};

export function readPalette(el: Element = document.documentElement): Palette {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
  const series: string[] = [];
  for (let i = 1; i <= 6; i++) series.push(v(`--chart-${i}`, FALLBACK.series[i - 1]!));
  return {
    series,
    grid: v('--chart-grid', FALLBACK.grid),
    text: v('--chart-text', FALLBACK.text),
    strong: v('--text-strong', FALLBACK.strong),
    surface: v('--surface', FALLBACK.surface),
    surfaceMuted: v('--surface-muted', FALLBACK.surfaceMuted),
    muted: v('--text-muted', FALLBACK.muted),
    border: v('--border', FALLBACK.border),
    ok: v('--ok', FALLBACK.ok),
    warn: v('--warn', FALLBACK.warn),
    danger: v('--danger', FALLBACK.danger),
    seqLow: v('--surface-muted', FALLBACK.seqLow),
    seqHigh: v('--chart-1', FALLBACK.seqHigh),
    font: v('--font-body', FALLBACK.font),
  };
}
