<script lang="ts">
  import AlertTriangle from '@lucide/svelte/icons/triangle-alert';
  import { meter, WARN_AT } from '#lib/charts/format.ts';
  import { m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';

  /** A used / allowance bar with a marker at the warn level (70%). Warn and over also say so in words and with an icon. */
  let { label, used, allowance, usedText, allowanceText, warnAt = WARN_AT, compact = false }: { label: string; used: number; allowance: number; usedText: string; allowanceText: string; warnAt?: number; compact?: boolean } = $props();
  const mt = $derived(meter(used, allowance, warnAt));
</script>

<div class="flex flex-col gap-1" data-meter data-warn={mt.warn ? '1' : '0'}>
  <div class="flex flex-wrap items-baseline justify-between gap-x-3">
    <span class={cn('text-sm', compact ? 'text-fg' : 'font-medium text-strong')}>{label}</span>
    <span class="flex items-center gap-1 text-sm font-semibold {mt.over ? 'text-danger' : mt.warn ? 'text-warn' : 'text-strong'}">
      {#if mt.warn}<AlertTriangle class="size-4" aria-hidden="true" />{/if}
      {mt.pct}%
      {#if mt.over}<span class="font-normal">{m.meter_over()}</span>{:else if mt.warn}<span class="font-normal">{m.meter_warn()}</span>{/if}
    </span>
  </div>
  <div class="relative h-3 rounded-pill bg-surface-muted" role="meter" aria-label={label} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, mt.pct)} aria-valuetext={m.meter_text({ pct: mt.pct, used: usedText, allowance: allowanceText })}>
    <div class="h-full rounded-pill {mt.over ? 'bg-danger' : mt.warn ? 'bg-warn' : 'bg-accent'}" style:width="{mt.fill}%"></div>
    <div class="absolute -top-1 -bottom-1 w-0.5 bg-strong" style:left="{warnAt * 100}%" title={m.meter_marker({ pct: Math.round(warnAt * 100) })} aria-hidden="true"></div>
  </div>
  {#if !compact}<p class="text-xs text-muted">{usedText} / {allowanceText}</p>{/if}
</div>
