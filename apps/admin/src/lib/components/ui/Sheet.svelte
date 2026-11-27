<script lang="ts">
  import { Dialog } from 'bits-ui';
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';

  /** A panel that slides in from a side (help drawer, mobile menu). Same focus trap and Escape handling as Dialog. */
  let { open = $bindable(false), side = 'right', title, description, class: cls = '', children }: { open?: boolean; side?: 'left' | 'right'; title: string; description?: string; class?: string; children: Snippet } = $props();
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[200] bg-black/50" />
    <Dialog.Content class={cn('sheet fixed inset-y-0 z-[201] flex w-[min(92vw,22rem)] flex-col overflow-y-auto border-line bg-surface p-5 shadow-[var(--shadow-lift)]', side === 'right' ? 'sheet-right right-0 border-l' : 'sheet-left left-0 border-r', cls)}>
      <div class="mb-3 flex items-start justify-between gap-4">
        <Dialog.Title class="text-lg font-semibold text-strong">{title}</Dialog.Title>
        <Dialog.Close class="rounded-card p-1 text-muted hover:bg-surface-muted hover:text-strong" aria-label={m.close()}><X class="size-5" aria-hidden="true" /></Dialog.Close>
      </div>
      {#if description}<Dialog.Description class="mb-3 text-sm text-muted">{description}</Dialog.Description>{/if}
      {@render children()}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
