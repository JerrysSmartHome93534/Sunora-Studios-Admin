<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.ts';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  let {
    open = $bindable(false),
    title,
    confirmLabel,
    danger = false,
    busy = false,
    onconfirm,
    children,
  }: { open?: boolean; title: string; confirmLabel: string; danger?: boolean; busy?: boolean; onconfirm: () => void; children?: Snippet } = $props();
</script>

<Dialog bind:open {title}>
  <div class="flex flex-col gap-4" data-testid="confirm-dialog">
    {#if children}<div class="text-fg">{@render children()}</div>{/if}
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (open = false)}>{m.sx_cancel()}</Button>
      <Button variant={danger ? 'danger' : 'default'} disabled={busy} onclick={onconfirm} data-testid="confirm-ok">{confirmLabel}</Button>
    </div>
  </div>
</Dialog>
