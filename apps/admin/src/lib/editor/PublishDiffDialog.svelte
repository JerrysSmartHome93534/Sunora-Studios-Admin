<script lang="ts">
  // An assistant-edited draft: Publish first shows live-versus-draft (GET /diff); acknowledged_diff is sent only after
  // the person confirms here.
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import { m } from '#lib/i18n.ts';
  import { contentApi } from './content-api.ts';
  import DiffView from './DiffView.svelte';
  import { errorText } from './errors.ts';
  import type { FieldChange } from './types.ts';

  let { open = $bindable(false), uuid, onconfirm, confirmLabel = m.ed_ai_confirm() }: { open?: boolean; uuid: string; onconfirm: () => Promise<string | null>; confirmLabel?: string } = $props();
  let changes = $state<FieldChange[] | null>(null);
  let error = $state('');
  let busy = $state(false);
  $effect(() => {
    if (!open) return;
    changes = null;
    error = '';
    contentApi.diff(uuid).then((r) => (changes = r.changes), (e) => (error = errorText(e)));
  });
  async function confirm(): Promise<void> {
    busy = true;
    const err = await onconfirm();
    busy = false;
    if (err) error = err;
    else open = false;
  }
</script>

<Dialog bind:open title={m.ed_ai_diff_title()} description={m.ed_ai_diff_hint()} class="w-[min(96vw,56rem)]">
  {#if error}<p class="mb-2 text-sm text-danger-text" role="alert">{error}</p>{/if}
  {#if changes}<DiffView {changes} before={m.ed_live()} after={m.ed_draft()} />{:else if !error}<p class="text-sm text-muted">{m.loading()}</p>{/if}
  <div class="mt-4 flex justify-end gap-2">
    <Button variant="outline" onclick={() => (open = false)}>{m.ed_cancel()}</Button>
    <Button disabled={!changes || busy} onclick={confirm} data-testid="ai-confirm-publish">{confirmLabel}</Button>
  </div>
</Dialog>
