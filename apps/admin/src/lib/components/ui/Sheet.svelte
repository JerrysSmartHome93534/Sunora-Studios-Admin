<script lang="ts">
  import { Dialog } from 'bits-ui';
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';

  /** A panel that slides in from a side (help drawer, phone area panels). Same focus trap and Escape handling as Dialog. */
  let { open = $bindable(false), side = 'right', title, description, class: cls = '', children }: { open?: boolean; side?: 'left' | 'right' | 'bottom'; title: string; description?: string; class?: string; children: Snippet } = $props();
  const sideClasses = {
    right: 'sheet-right inset-y-0 right-0 w-[min(92vw,22rem)] border-l',
    left: 'sheet-left inset-y-0 left-0 w-[min(92vw,22rem)] border-r',
    bottom: 'sheet-bottom inset-x-0 bottom-0 max-h-[85vh] rounded-t-card border-t',
  };
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[200] bg-overlay" />
    <Dialog.Content class={cn('sheet fixed z-[201] flex flex-col overflow-y-auto border-line bg-surface p-5 shadow-[var(--shadow-lift)]', sideClasses[side], cls)}>
      <div class="mb-3 flex items-start justify-between gap-4">
        <Dialog.Title class="text-lg font-semibold text-strong">{title}</Dialog.Title>
        <Dialog.Close class="rounded-card p-1 text-muted hover:bg-surface-muted hover:text-strong" aria-label={m.close()}><X class="size-5" aria-hidden="true" /></Dialog.Close>
      </div>
      {#if description}<Dialog.Description class="mb-3 text-sm text-muted">{description}</Dialog.Description>{/if}
      {@render children()}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
