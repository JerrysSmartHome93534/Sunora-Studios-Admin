<script lang="ts">
  import { cn } from '#lib/utils.ts';
  /** A short row of choices (7 / 30 / 90 days). One value selected; the others are plain buttons. */
  let { value = $bindable(), options, label }: { value: string; options: { value: string; label: string }[]; label: string } = $props();
</script>

<div role="group" aria-label={label} class="inline-flex rounded-card border border-line bg-surface p-0.5">
  {#each options as o (o.value)}
    <button
      type="button"
      aria-pressed={value === o.value}
      data-value={o.value}
      class={cn('h-8 rounded-[calc(var(--r-sm)-2px)] px-3 text-sm font-medium transition-colors', value === o.value ? 'bg-accent text-on-accent' : 'text-fg hover:bg-surface-muted')}
      onclick={() => (value = o.value)}>{o.label}</button
    >
  {/each}
</div>
