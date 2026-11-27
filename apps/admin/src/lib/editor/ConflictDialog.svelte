<script lang="ts">
  // "Someone else changed this": reload theirs, view the difference, or keep mine (saved over the latest version;
  // theirs stays in Revisions and Revert brings it back).
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import { m } from '#lib/i18n.ts';
  import { compareData } from './diff.ts';
  import DiffView from './DiffView.svelte';
  import type { ItemEditor } from './editor.svelte.ts';

  let { ed }: { ed: ItemEditor } = $props();
  let open = $state(false);
  // The dialog stays until a choice is made (autosave is paused meanwhile).
  $effect(() => {
    const want = ed.conflict.phase !== 'idle';
    if (open !== want) open = want;
  });
  const changes = $derived(ed.conflict.phase === 'diff' && ed.theirs && ed.form ? compareData(ed.theirs.data as unknown as Record<string, unknown>, $state.snapshot(ed.form) as unknown as Record<string, unknown>) : []);
  const keeping = $derived(ed.conflict.phase === 'keeping');
</script>

<Dialog bind:open title={m.ed_conflict_title()} description={m.ed_conflict_hint({ who: ed.theirs?.modified_by ?? '?' })} class="w-[min(96vw,48rem)]">
  {#if ed.conflict.phase === 'open' && ed.conflict.error}<p class="mb-2 text-sm text-danger-text" role="alert">{ed.conflict.error}</p>{/if}
  {#if ed.conflict.phase === 'diff'}<DiffView {changes} before={m.ed_conflict_theirs()} after={m.ed_conflict_mine()} />{/if}
  <div class="mt-4 flex flex-wrap justify-end gap-2">
    {#if ed.conflict.phase === 'diff'}<Button variant="outline" onclick={() => ed.step('back')}>{m.ed_back()}</Button>{:else}<Button variant="outline" onclick={() => ed.step('diff')} disabled={keeping}>{m.ed_conflict_diff()}</Button>{/if}
    <Button variant="outline" onclick={() => ed.reloadTheirs()} disabled={keeping}>{m.ed_conflict_reload()}</Button>
    <Button onclick={() => ed.keepMine()} disabled={keeping}>{m.ed_conflict_keep()}</Button>
  </div>
  <p class="mt-3 text-xs text-muted">{m.ed_conflict_keep_note()}</p>
</Dialog>
