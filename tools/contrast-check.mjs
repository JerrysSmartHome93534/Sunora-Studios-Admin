#!/usr/bin/env node
// Proves the brand tokens are readable: every text/background pair in packages/theme/src/tokens.css, light and dark,
// meets WCAG AA (4.5:1). Text that sits on the page is checked against plain --bg AND the glow's strongest point
// (all three --glow-N layers composited at full strength over --bg, which is darker/brighter than any real spot),
// and against the admin's translucent header/sidebar over that point ('glass').
//   node tools/contrast-check.mjs [path/to/tokens.css]      exit 1 on any failure
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIN = 4.5;

/** Variables in the :root block (light) and the :root[data-theme="dark"] block (dark). */
export function parseTokens(css) {
  const block = (re) => {
    const m = css.match(re);
    if (!m) throw new Error(`block not found: ${re}`);
    const vars = {};
    for (const [, k, v] of m[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) vars[k] = v.trim();
    return vars;
  };
  const light = block(/^:root(?:, \.theme-light)?\s*\{([\s\S]*?)\n\}/m);
  const dark = { ...light, ...block(/:root\[data-theme="dark"\](?:, \.theme-dark)?\s*\{([\s\S]*?)\n\}/) };
  return { light, dark };
}

function rgba(v) {
  const s = v.trim();
  let m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return [p[0], p[1], p[2], p[3] ?? 1];
  }
  throw new Error(`not a colour: ${v}`);
}
const over = (top, base) => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1);
const lum = ([r, g, b]) => {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** Pairs to prove: [text token, background token]. 'glow' = the page at the glow's strongest point. */
export const PAIRS = [
  ...['text', 'text-strong', 'text-muted', 'accent-text', 'chart-text'].flatMap((t) =>
    ['bg', 'glow', 'glass', 'surface', 'surface-muted'].map((b) => [t, b]),
  ),
  ['on-accent', 'accent'],
  ['error-text', 'error-bg'],
  ['on-banner', 'banner-bg'],
  ['text-strong', 'ok-soft'],
  ['text-strong', 'warn-soft'],
  ['danger', 'surface'],
  ['ok', 'surface'],
  ['warn', 'surface'],
];

export function check(vars) {
  const bg = rgba(vars.bg);
  const glow = ['glow-1', 'glow-2', 'glow-3'].reduce((acc, k) => over(rgba(vars[k]), acc), bg);
  // 'glass' = the admin header and sidebar: --surface at 85% over the glow's strongest point (bg-surface/85).
  const glass = over([...rgba(vars.surface).slice(0, 3), 0.85], glow);
  const colour = (k) => (k === 'glow' ? glow : k === 'glass' ? glass : over(rgba(vars[k]), bg));
  return PAIRS.map(([t, b]) => ({ text: t, on: b, ratio: ratio(colour(t), colour(b)) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? new URL('../packages/theme/src/tokens.css', import.meta.url);
  const themes = parseTokens(readFileSync(file, 'utf8'));
  let bad = 0;
  for (const [name, vars] of Object.entries(themes)) {
    for (const r of check(vars)) {
      const ok = r.ratio >= MIN;
      if (!ok) bad++;
      if (!ok || process.argv.includes('--all')) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} --${r.text} on ${r.on}: ${r.ratio.toFixed(2)}`);
    }
  }
  console.log(bad ? `❌ ${bad} pair(s) under ${MIN}:1` : `✅ all ${PAIRS.length * 2} pairs ≥ ${MIN}:1 (light + dark)`);
  process.exit(bad ? 1 : 0);
}
