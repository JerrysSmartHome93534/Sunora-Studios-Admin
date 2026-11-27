<script lang="ts">
  import { m, t } from '#lib/i18n.ts';
  import { visibleSections } from '#lib/sections.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import Dialog from '../ui/Dialog.svelte';

  const sections = $derived(visibleSections(session.data?.modules));
  const kbd = 'rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-strong';
</script>

<Dialog bind:open={ui.shortcuts} title={m.shortcuts_title()}>
  <h3 class="mb-1 text-sm font-semibold text-strong">{m.shortcuts_general()}</h3>
  <ul class="mb-4 text-sm">
    <li class="flex items-center justify-between py-1"><span>{m.shortcuts_this_dialog()}</span><kbd class={kbd}>?</kbd></li>
  </ul>
  <h3 class="mb-1 text-sm font-semibold text-strong">{m.shortcuts_go_to()}</h3>
  <ul class="grid grid-cols-1 gap-x-6 text-sm sm:grid-cols-2" data-testid="shortcut-list">
    {#each sections as s (s.id)}
      <li class="flex items-center justify-between gap-2 py-1">
        <span>{t(s.labelKey)}</span>
        <span class="whitespace-nowrap"><kbd class={kbd}>g</kbd> {m.shortcuts_then()} <kbd class={kbd}>{s.key}</kbd></span>
      </li>
    {/each}
  </ul>
</Dialog>
