// Chart colours and sizes come from the brand tokens (@tpl/theme/tokens.css). Canvas cannot use var() or light-dark(), so
// each token is resolved through a probe element at mount and again on every light/dark change.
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
  /** Axis, legend and label text, and tooltip text, in px. */
  fontSize: number;
  tipSize: number;
}

export function readPalette(el: Element = document.documentElement): Palette {
  const probe = el.appendChild(document.createElement('i'));
  const read = (prop: 'color' | 'fontSize', token: string): string => {
    probe.style[prop] = `var(${token})`;
    return getComputedStyle(probe)[prop];
  };
  const colour = (token: string): string => read('color', token);
  const size = (token: string): number => parseFloat(read('fontSize', token));
  const palette: Palette = {
    series: [1, 2, 3, 4, 5, 6].map((i) => colour(`--chart-${i}`)),
    grid: colour('--chart-grid'),
    text: colour('--chart-text'),
    strong: colour('--text-strong'),
    surface: colour('--surface'),
    surfaceMuted: colour('--surface-muted'),
    muted: colour('--text-muted'),
    border: colour('--border'),
    ok: colour('--ok'),
    warn: colour('--warn'),
    danger: colour('--danger'),
    seqLow: colour('--surface-muted'),
    seqHigh: colour('--chart-1'),
    font: getComputedStyle(el).getPropertyValue('--font-body').trim(),
    fontSize: size('--fs-chart'),
    tipSize: size('--fs-sm'),
  };
  probe.remove();
  return palette;
}
