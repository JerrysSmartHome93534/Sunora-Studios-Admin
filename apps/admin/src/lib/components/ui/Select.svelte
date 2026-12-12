<script lang="ts">
  import { Select } from 'bits-ui';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { cn } from '#lib/utils.ts';

  interface Option {
    value: string;
    label: string;
  }
  let { value = $bindable(''), options, label, onchange, class: cls = '' }: { value?: string; options: Option[]; label: string; onchange?: (v: string) => void; class?: string } = $props();
  const shown = $derived(options.find((o) => o.value === value)?.label ?? '');
</script>

<Select.Root type="single" bind:value items={options} onValueChange={(v: string) => onchange?.(v)}>
  <Select.Trigger aria-label={label} class={cn('inline-flex h-9 min-w-32 items-center justify-between gap-2 rounded-card border border-line bg-surface px-3 text-sm text-strong', cls)}>
    <span class="truncate" title={shown}>{shown}</span>
    <ChevronDown class="size-4 shrink-0 text-muted" aria-hidden="true" />
  </Select.Trigger>
  <Select.Portal>
    <Select.Content sideOffset={4} class="z-[150] max-h-72 min-w-[var(--bits-select-anchor-width)] overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-[var(--shadow-lift)]">
      <Select.Viewport>
        {#each options as o (o.value)}
          <Select.Item value={o.value} label={o.label} class="flex cursor-pointer items-center justify-between gap-2 rounded-card px-3 py-2 text-sm text-fg outline-none data-[highlighted]:bg-surface-muted data-[highlighted]:text-strong">
            {#snippet children({ selected })}
              {o.label}
              {#if selected}<Check class="size-4" aria-hidden="true" />{/if}
            {/snippet}
          </Select.Item>
        {/each}
      </Select.Viewport>
    </Select.Content>
  </Select.Portal>
</Select.Root>
