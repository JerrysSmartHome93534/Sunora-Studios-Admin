// Pure builders: data + palette in, ECharts option object out. No ECharts import, so these are cheap to test and never
// land in the first-load chunk. Mark specs follow the dataviz skill: 2px lines, 4px rounded data-ends, 2px surface
// gaps between fills, a legend for 2+ series, quiet grid, one axis.
import type { Palette } from './palette.ts';

export type Option = Record<string, unknown>;

const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (n: number): string => n.toLocaleString();

const tooltip = (p: Palette, extra: Option = {}): Option => ({
  backgroundColor: p.surface,
  borderColor: p.border,
  borderWidth: 1,
  padding: [8, 10],
  textStyle: { color: p.strong, fontFamily: p.font, fontSize: p.tipSize },
  extraCssText: 'box-shadow:var(--shadow-lift);border-radius:8px;',
  confine: true,
  ...extra,
});

const legend = (p: Palette, show: boolean, extra: Option = {}): Option => ({
  show,
  icon: 'roundRect',
  itemWidth: 14,
  itemHeight: 4,
  itemGap: 16,
  textStyle: { color: p.text, fontFamily: p.font, fontSize: p.fontSize },
  ...extra,
});

const base = (p: Palette): Option => ({ backgroundColor: 'transparent', textStyle: { color: p.text, fontFamily: p.font, fontSize: p.fontSize } });

export interface LineSeries {
  name: string;
  values: (number | null)[];
  /** Drawn as the dashed, muted previous-period series. */
  previous?: boolean;
}

export function sparkOption(values: number[], p: Palette, color = p.series[0]!): Option {
  const last = values.length - 1;
  return {
    ...base(p),
    grid: { left: 2, right: 6, top: 4, bottom: 2 },
    xAxis: { type: 'category', show: false, boundaryGap: false, data: values.map((_, i) => i) },
    yAxis: { type: 'value', show: false, min: 0 },
    tooltip: tooltip(p, { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: p.muted } }, valueFormatter: (v: number) => num(v) }),
    series: [
      {
        type: 'line',
        data: values.map((v, i) => (i === last ? { value: v, symbol: 'circle', symbolSize: 7, itemStyle: { color, borderColor: p.surface, borderWidth: 2 } } : v)),
        symbol: 'none',
        lineStyle: { width: 2, color },
        itemStyle: { color },
        areaStyle: { color, opacity: 0.1 },
        z: 3,
      },
    ],
  };
}

export function lineOption(o: { x: string[]; series: LineSeries[]; p: Palette; fmtX?: (s: string) => string; fmtTip?: (s: string, i: number) => string; smoothMax?: number }): Option {
  const { x, series, p } = o;
  const fmtX = o.fmtX ?? ((s: string) => s);
  const showLegend = series.length >= 2;
  let slot = 0;
  return {
    ...base(p),
    grid: { left: 8, right: 14, top: showLegend ? 36 : 12, bottom: 4, containLabel: true },
    legend: legend(p, showLegend, { top: 0, left: 0 }),
    tooltip: tooltip(p, {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: p.muted, width: 1 } },
      formatter: (params: { seriesName: string; value: number | null; color: string; dataIndex: number; marker: string }[]) => {
        const i = params[0]?.dataIndex ?? 0;
        const title = o.fmtTip ? o.fmtTip(x[i] ?? '', i) : fmtX(x[i] ?? '');
        const rows = params
          .filter((r) => r.value !== null && r.value !== undefined)
          .map((r) => `<div style="display:flex;align-items:center;gap:8px;margin-top:2px"><span style="width:12px;height:2px;background:${esc(r.color)};display:inline-block"></span><strong>${esc(num(r.value as number))}</strong><span style="opacity:.75">${esc(r.seriesName)}</span></div>`)
          .join('');
        return `<div style="opacity:.75;font-size:${p.fontSize}px">${esc(title)}</div>${rows}`;
      },
    }),
    xAxis: { type: 'category', boundaryGap: false, data: x, axisLine: { lineStyle: { color: p.grid } }, axisTick: { show: false }, axisLabel: { color: p.text, hideOverlap: true, formatter: (v: string) => fmtX(v) } },
    yAxis: { type: 'value', minInterval: 1, splitNumber: 4, axisLabel: { color: p.text, formatter: (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : String(v)) }, splitLine: { lineStyle: { color: p.grid } } },
    series: series.map((s) => {
      const color = s.previous ? p.muted : p.series[slot++ % p.series.length]!;
      return {
        name: s.name,
        type: 'line',
        data: s.values,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: s.previous ? 1.5 : 2, color, type: s.previous ? 'dashed' : 'solid', opacity: s.previous ? 0.9 : 1 },
        itemStyle: { color, borderColor: p.surface, borderWidth: 2 },
        areaStyle: !s.previous && series.filter((x2) => !x2.previous).length === 1 ? { color, opacity: 0.08 } : undefined,
        emphasis: { focus: 'none' },
        z: s.previous ? 2 : 3,
      };
    }),
  };
}

/** A series colour: a palette role (status colours stay reserved for status) or a literal colour. */
export type ColorRole = 'danger' | 'ok' | 'warn' | 'muted' | (string & {});

export interface BarSeries {
  name: string;
  values: number[];
}

export function barsOption(o: { categories: string[]; series: BarSeries[]; p: Palette; stacked?: boolean; horizontal?: boolean; unit?: string; colors?: (ColorRole | undefined)[] }): Option {
  const { categories, series, p } = o;
  const horizontal = o.horizontal ?? false;
  const stacked = o.stacked ?? false;
  const showLegend = series.length >= 2;
  const catAxis = { type: 'category', data: categories, inverse: horizontal, axisTick: { show: false }, axisLine: { lineStyle: { color: p.grid } }, axisLabel: { color: p.text, hideOverlap: false, width: horizontal ? 130 : undefined, overflow: 'truncate', interval: 0 } };
  const valAxis = { type: 'value', minInterval: 1, splitNumber: 4, axisLabel: { color: p.text, formatter: (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : String(v)) }, splitLine: { lineStyle: { color: p.grid } } };
  const radius = (last: boolean) => (!stacked || last ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0);
  return {
    ...base(p),
    grid: { left: 8, right: horizontal ? 36 : 12, top: showLegend ? 36 : 12, bottom: 4, containLabel: true },
    legend: legend(p, showLegend, { top: 0, left: 0 }),
    tooltip: tooltip(p, stacked || showLegend ? { trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: p.grid } }, valueFormatter: (v: number) => `${num(v)}${o.unit ?? ''}` } : { trigger: 'item', valueFormatter: (v: number) => `${num(v)}${o.unit ?? ''}` }),
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    series: series.map((s, i) => {
      const role = o.colors?.[i];
      const color = role === 'danger' ? p.danger : role === 'ok' ? p.ok : role === 'warn' ? p.warn : role === 'muted' ? p.muted : (role ?? p.series[i % p.series.length]!);
      return {
        name: s.name,
        type: 'bar',
        data: s.values,
        stack: stacked ? 'total' : undefined,
        barMaxWidth: 26,
        barCategoryGap: '35%',
        itemStyle: { color, borderRadius: radius(i === series.length - 1), borderColor: p.surface, borderWidth: stacked ? 2 : 0 },
        emphasis: { itemStyle: { color, opacity: 0.85 } },
        label: !stacked && series.length === 1 && categories.length <= 12 ? { show: true, position: horizontal ? 'right' : 'top', color: p.strong, fontSize: p.fontSize, formatter: (d: { value: number }) => num(d.value) } : { show: false },
      };
    }),
  };
}

export function donutOption(o: { items: { name: string; value: number }[]; p: Palette; otherName?: string }): Option {
  const { items, p } = o;
  const total = items.reduce((n, i) => n + i.value, 0);
  return {
    ...base(p),
    legend: legend(p, true, { bottom: 0, left: 'center', type: 'scroll', formatter: (n: string) => (n.length > 18 ? `${n.slice(0, 17)}…` : n) }),
    tooltip: tooltip(p, {
      trigger: 'item',
      formatter: (d: { name: string; value: number; color: string }) => `<div style="display:flex;align-items:center;gap:8px"><span style="width:12px;height:2px;background:${esc(d.color)};display:inline-block"></span><strong>${esc(num(d.value))}</strong><span style="opacity:.75">${esc(d.name)} (${total ? Math.round((d.value / total) * 100) : 0}%)</span></div>`,
    }),
    series: [
      {
        type: 'pie',
        radius: ['52%', '76%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: true,
        padAngle: 1,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: { borderColor: p.surface, borderWidth: 2, borderRadius: 4 },
        emphasis: { scale: true, scaleSize: 4 },
        data: items.map((it, i) => ({ name: it.name, value: it.value, itemStyle: { color: o.otherName && it.name === o.otherName ? p.muted : p.series[i % p.series.length] } })),
      },
    ],
  };
}

export function heatmapOption(o: { xLabels: string[]; yLabels: string[]; cells: [number, number, number][]; max: number; p: Palette; unit?: string }): Option {
  const { p } = o;
  return {
    ...base(p),
    grid: { left: 8, right: 12, top: 8, bottom: 44, containLabel: true },
    tooltip: tooltip(p, {
      trigger: 'item',
      formatter: (d: { value: [number, number, number] }) => `<strong>${esc(num(d.value[2]))}</strong> <span style="opacity:.75">${esc(o.yLabels[d.value[1]] ?? '')} ${esc(o.xLabels[d.value[0]] ?? '')}${esc(o.unit ?? '')}</span>`,
    }),
    xAxis: { type: 'category', data: o.xLabels, splitArea: { show: false }, axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: p.text, interval: 2 } },
    yAxis: { type: 'category', data: o.yLabels, inverse: true, axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: p.text } },
    visualMap: { min: 0, max: Math.max(1, o.max), calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 120, textStyle: { color: p.text }, inRange: { color: [p.seqLow, p.seqHigh] } },
    series: [{ type: 'heatmap', data: o.cells, itemStyle: { borderColor: p.surface, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: p.strong, borderWidth: 1 } } }],
  };
}
