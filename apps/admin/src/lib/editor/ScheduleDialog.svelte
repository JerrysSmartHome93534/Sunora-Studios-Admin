<script lang="ts">
  // Publish-at / unpublish-at. Shown and typed in the browser's local time (zone named); stored in UTC.
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { m } from '#lib/i18n.ts';
  import { utcToLocalInput, zoneName } from './time.ts';

  let { open = $bindable(false), publishAt, unpublishAt, onsave }: { open?: boolean; publishAt: string | null; unpublishAt: string | null; onsave: (p: string | null, u: string | null) => Promise<string | null> } = $props();
  let pub = $state('');
  let unpub = $state('');
  let error = $state('');
  let busy = $state(false);
  $effect(() => {
    if (open) {
      pub = utcToLocalInput(publishAt);
      unpub = utcToLocalInput(unpublishAt);
      error = '';
    }
  });
  const iso = (v: string) => (v ? new Date(v).toISOString() : null);
  async function save(): Promise<void> {
    busy = true;
    const err = await onsave(iso(pub), iso(unpub));
    busy = false;
    if (err) error = err;
    else open = false;
  }
</script>

<Dialog bind:open title={m.ed_sched_title()} description={m.ed_sched_hint({ zone: zoneName() })}>
  <form class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), void save())}>
    <label class="text-sm font-medium text-strong">{m.ed_sched_publish_at()}<Input type="datetime-local" bind:value={pub} data-testid="sched-pub" /></label>
    <label class="text-sm font-medium text-strong">{m.ed_sched_unpublish_at()}<Input type="datetime-local" bind:value={unpub} /></label>
    <p class="text-xs text-muted">{m.ed_sched_clear()}</p>
    {#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (open = false)}>{m.ed_cancel()}</Button>
      <Button type="submit" disabled={busy}>{m.ed_sched_save()}</Button>
    </div>
  </form>
</Dialog>
