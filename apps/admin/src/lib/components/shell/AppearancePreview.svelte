<script lang="ts">
  // A small copy of the console in the staged look: its own light/dark class and custom properties, so it never
  // touches the live page. Components are the real token classes (bg-accent, text-muted, ...), so what you see here
  // is what Apply gives.
  import { themeVars, type Prefs, type Resolved } from '@tpl/core/appearance';
  import { m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';

  let { prefs, mode, textSize }: { prefs: Prefs; mode: Resolved; textSize: number } = $props();
  const style = $derived(Object.entries(themeVars(prefs, mode)).map(([k, v]) => `${k}:${v}`).join(';'));
  const bars = [62, 80, 45, 92, 70, 55, 84];
</script>

<div
  class={cn(mode === 'dark' ? 'theme-dark' : 'theme-light', 'overflow-hidden rounded-card border border-line text-fg')}
  style="{style};background-color:var(--bg);background-image:var(--bg-glow);color-scheme:{mode}"
  data-testid="appearance-preview"
  data-mode={mode}
  aria-hidden="true"
>
  <div style="zoom:{textSize / 100}">
    <div class="flex items-center gap-2 border-b border-line bg-surface/85 px-3 py-2 backdrop-blur-md">
      <span class="text-sm font-semibold text-strong">{m.view_preview_title()}</span>
      <span class="rounded-pill bg-warn-soft px-2 py-0.5 text-xs font-semibold text-strong">{m.view_preview_badge()}</span>
      <span class="ml-auto font-mono text-xs text-muted">v1.0.0</span>
    </div>
    <div class="flex">
      <div class="w-24 shrink-0 space-y-1 border-r border-line bg-surface/85 p-2 text-xs">
        <div class="rounded-card bg-accent px-2 py-1.5 font-medium text-on-accent" data-testid="preview-selected">{m.view_preview_nav_overview()}</div>
        <div class="rounded-card px-2 py-1.5 text-fg">{m.view_preview_nav_pages()}</div>
        <div class="rounded-card px-2 py-1.5 text-fg">{m.view_preview_nav_media()}</div>
      </div>
      <div class="min-w-0 flex-1 space-y-3 p-3">
        <div class="rounded-card border border-line bg-surface p-3">
          <p class="text-xs text-muted">{m.view_preview_kpi()}</p>
          <p class="text-2xl font-bold text-strong">24,725</p>
          <p class="text-xs"><span class="font-semibold text-ok">↑ 28.8%</span> <span class="text-muted">{m.view_preview_vs()}</span></p>
          <div class="mt-2 flex h-10 items-end gap-1">
            {#each bars as h, i (i)}<span class="flex-1 rounded-t-sm" style="height:{h}%;background:var(--chart-{(i % 3) + 1})"></span>{/each}
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <span class="inline-flex h-8 items-center rounded-card bg-accent px-3 text-sm font-medium text-on-accent">{m.view_preview_publish()}</span>
          <span class="inline-flex h-8 items-center rounded-card border border-line bg-surface px-3 text-sm font-medium text-strong">{m.view_preview_preview()}</span>
        </div>
        <div class="flex h-8 items-center rounded-card border border-line bg-surface px-2 text-sm text-muted ring-2 ring-ring/60">{m.view_preview_search()}</div>
        <div class="flex flex-wrap gap-1.5 text-xs font-semibold">
          <span class="rounded-pill bg-ok-soft px-2 py-0.5 text-strong">{m.view_preview_live()}</span>
          <span class="rounded-pill bg-warn-soft px-2 py-0.5 text-strong">{m.view_preview_draft()}</span>
          <span class="rounded-pill bg-danger-soft px-2 py-0.5 text-danger-text">{m.view_preview_failed()}</span>
        </div>
        <p class="text-sm">{m.view_preview_body()} <span class="font-medium text-accent-text underline">{m.view_preview_link()}</span></p>
      </div>
    </div>
  </div>
</div>
