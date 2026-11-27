<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import { m } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { cn } from '#lib/utils.ts';

  const tone: Record<'info' | 'success' | 'error', string> = { info: 'border-line', success: 'border-ok', error: 'border-danger' };
</script>

<!-- A live region: new toasts are announced without taking focus. -->
<div role="region" aria-label={m.toast_region()} aria-live="polite" class="pointer-events-none fixed right-4 bottom-4 z-[300] flex w-[min(92vw,22rem)] flex-col gap-2">
  {#each toasts.items as t (t.id)}
    <div role={t.kind === 'error' ? 'alert' : 'status'} class={cn('pointer-events-auto flex items-start gap-3 rounded-card border bg-surface p-3 text-sm text-strong shadow-[var(--shadow-lift)]', tone[t.kind])}>
      <p class="flex-1">{t.text}</p>
      <button type="button" class="rounded-card p-0.5 text-muted hover:text-strong" aria-label={m.toast_dismiss()} onclick={() => toasts.dismiss(t.id)}><X class="size-4" aria-hidden="true" /></button>
    </div>
  {/each}
</div>
