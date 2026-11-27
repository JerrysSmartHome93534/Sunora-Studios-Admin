// Admin appearance (the View panel): each signed-in person's own look. The public site never reads this; its brand
// is packages/theme/src/tokens.css. A choice becomes CSS custom properties set on <html> (or on the preview box),
// overriding the tokens.css defaults. Every palette x mode x high-contrast pair is proven readable by
// tools/test/appearance.test.ts with the same rules as tokens.css (tools/contrast-check.mjs).
import { z } from 'zod';

export const MODES = ['system', 'light', 'dark', 'schedule'] as const;
export const BACKGROUNDS = ['glow', 'soft', 'plain'] as const;
export const TEXT_SIZES = [90, 100, 110, 125] as const;
export type Mode = (typeof MODES)[number];
export type Background = (typeof BACKGROUNDS)[number];
export type Resolved = 'light' | 'dark';

type Rgb = readonly [number, number, number];
interface ModeColours {
  accent: string;
  onAccent: string;
  accentText: string;
  /** Three glow colours: top left, middle left, bottom right. */
  glow: readonly [Rgb, Rgb, Rgb];
}
export interface Palette {
  code: string;
  light: ModeColours;
  dark: ModeColours;
}

/** Hand-picked palettes, each with its own glow. The first is the default and matches tokens.css. */
export const PALETTES = [
  { code: 'violet', light: { accent: '#4B3C9E', onAccent: '#FFFFFF', accentText: '#42348F', glow: [[150, 120, 225], [100, 150, 220], [100, 175, 130]] },
    dark: { accent: '#B4A5F5', onAccent: '#17132B', accentText: '#C3B7F8', glow: [[120, 90, 205], [60, 110, 175], [65, 135, 95]] } },
  { code: 'blue', light: { accent: '#1D5DB5', onAccent: '#FFFFFF', accentText: '#174790', glow: [[100, 150, 230], [90, 180, 190], [150, 130, 225]] },
    dark: { accent: '#7FB0FF', onAccent: '#0E1A2E', accentText: '#9CC2FF', glow: [[60, 110, 190], [50, 140, 150], [110, 90, 200]] } },
  { code: 'teal', light: { accent: '#0F6E6E', onAccent: '#FFFFFF', accentText: '#0A5656', glow: [[80, 180, 170], [100, 150, 220], [120, 190, 130]] },
    dark: { accent: '#5FD1C4', onAccent: '#0B2420', accentText: '#7FDCD1', glow: [[30, 115, 108], [55, 100, 160], [60, 120, 80]] } },
  { code: 'sage', light: { accent: '#3B6E47', onAccent: '#FFFFFF', accentText: '#2E5637', glow: [[110, 180, 120], [100, 175, 165], [130, 165, 215]] },
    dark: { accent: '#8FD3A0', onAccent: '#0F2416', accentText: '#A3DDB2', glow: [[65, 135, 85], [50, 130, 120], [70, 110, 170]] } },
  { code: 'rust', light: { accent: '#A24A1F', onAccent: '#FFFFFF', accentText: '#833B19', glow: [[225, 140, 100], [225, 180, 110], [215, 130, 150]] },
    dark: { accent: '#F0A07A', onAccent: '#2A1408', accentText: '#F4B597', glow: [[170, 90, 50], [160, 120, 50], [150, 70, 95]] } },
  { code: 'rose', light: { accent: '#A8355A', onAccent: '#FFFFFF', accentText: '#872C49', glow: [[225, 120, 160], [170, 130, 225], [235, 160, 130]] },
    dark: { accent: '#F28FB0', onAccent: '#2B0F1A', accentText: '#F5A9C2', glow: [[170, 60, 110], [110, 80, 190], [170, 100, 70]] } },
] as const satisfies readonly Palette[];
export type PaletteCode = (typeof PALETTES)[number]['code'];
export const PALETTE_CODES = PALETTES.map((p) => p.code) as [PaletteCode, ...PaletteCode[]];

/** Glow strength per mode and background style (alpha of the three blooms). */
const GLOW_ALPHA: Record<Resolved, readonly [number, number, number]> = { light: [0.26, 0.22, 0.24], dark: [0.26, 0.22, 0.22] };
const BACKGROUND_FACTOR: Record<Background, number> = { glow: 1, soft: 0.5, plain: 0 };

/** High contrast: darker (light) or brighter (dark) text and borders; the accent stays. */
const HIGH_CONTRAST: Record<Resolved, Record<string, string>> = {
  light: { '--text': '#1F1D2B', '--text-strong': '#000000', '--text-muted': '#2F2D3D', '--chart-text': '#2F2D3D', '--border': '#6E6A85', '--border-soft': 'rgba(0,0,0,.28)' },
  dark: { '--text': '#E6E4F0', '--text-strong': '#FFFFFF', '--text-muted': '#D0CDE0', '--chart-text': '#D0CDE0', '--border': '#8A86A3', '--border-soft': 'rgba(255,255,255,.28)' },
};

export const prefsSchema = z.strictObject({
  mode: z.enum(MODES).default('system'),
  light_hour: z.number().int().min(0).max(23).default(7),
  dark_hour: z.number().int().min(0).max(23).default(19),
  accent: z.enum(PALETTE_CODES).default('violet'),
  background: z.enum(BACKGROUNDS).default('glow'),
  high_contrast: z.boolean().default(false),
});
export type Prefs = z.infer<typeof prefsSchema>;
export const DEFAULT_PREFS: Prefs = prefsSchema.parse({});

/** Read stored or sent preferences; anything unknown or invalid falls back to the default for that field. */
export function readPrefs(raw: unknown): Prefs {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [k, field] of Object.entries(prefsSchema.shape)) {
    const r = (field as z.ZodType).safeParse(o[k]);
    out[k] = r.success ? r.data : (DEFAULT_PREFS as Record<string, unknown>)[k];
  }
  return out as Prefs;
}

/** Light or dark right now. Schedule: light from light_hour until dark_hour (wraps past midnight when reversed). */
export function resolveMode(p: Pick<Prefs, 'mode' | 'light_hour' | 'dark_hour'>, hour: number, systemDark: boolean): Resolved {
  if (p.mode === 'light' || p.mode === 'dark') return p.mode;
  if (p.mode === 'system') return systemDark ? 'dark' : 'light';
  const { light_hour: l, dark_hour: d } = p;
  if (l === d) return systemDark ? 'dark' : 'light';
  const isLight = l < d ? hour >= l && hour < d : hour >= l || hour < d;
  return isLight ? 'light' : 'dark';
}

/** The next hour boundary at which a schedule flips, as ms from `now` (for one timer instead of polling). */
export function msUntilNextFlip(p: Pick<Prefs, 'light_hour' | 'dark_hour'>, now: Date): number {
  const next = (h: number) => {
    const t = new Date(now);
    t.setHours(h, 0, 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    return t.getTime() - now.getTime();
  };
  return Math.min(next(p.light_hour), next(p.dark_hour));
}

export const paletteOf = (code: string): Palette => PALETTES.find((p) => p.code === code) ?? PALETTES[0];

const rgba = ([r, g, b]: Rgb, a: number) => `rgba(${r},${g},${b},${Math.round(a * 1000) / 1000})`;
/** The --bg-glow value for three glow variables (same shapes as tokens.css). */
export const GLOW_LAYERS =
  'radial-gradient(60vmax 48vmax at 6% 4%, var(--glow-1), transparent 70%), radial-gradient(52vmax 44vmax at 20% 58%, var(--glow-2), transparent 70%), radial-gradient(62vmax 52vmax at 94% 96%, var(--glow-3), transparent 70%)';

/** CSS custom properties for one person's choice in one mode. Set them on <html> (or a preview box). */
export function themeVars(p: Pick<Prefs, 'accent' | 'background' | 'high_contrast'>, mode: Resolved): Record<string, string> {
  const c = paletteOf(p.accent)[mode];
  const f = BACKGROUND_FACTOR[p.background] * (p.high_contrast ? 0.5 : 1);
  const a = GLOW_ALPHA[mode];
  return {
    '--accent': c.accent,
    '--on-accent': c.onAccent,
    '--accent-text': c.accentText,
    '--accent-border': p.high_contrast ? (mode === 'light' ? '#000000' : '#FFFFFF') : c.accent,
    '--chart-1': c.accent,
    '--glow-1': rgba(c.glow[0], a[0] * f),
    '--glow-2': rgba(c.glow[1], a[1] * f),
    '--glow-3': rgba(c.glow[2], a[2] * f),
    '--bg-glow': f === 0 ? 'none' : GLOW_LAYERS,
    ...(p.high_contrast ? HIGH_CONTRAST[mode] : {}),
  };
}

/** Every custom property themeVars can set (to clear them when going back to the defaults). */
export const THEME_VAR_NAMES = [...new Set([...Object.keys(themeVars({ accent: 'violet', background: 'glow', high_contrast: true }, 'light'))])];
