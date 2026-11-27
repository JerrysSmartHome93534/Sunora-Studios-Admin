<script lang="ts">
  // Actions on the selected items: trash, tag, board stage (POST /api/content/bulk, at most 50 per call).
  import Button from '#lib/components/ui/Button.svelte';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { contentApi } from './content-api.ts';
  import { errorText } from './errors.ts';

  let { selected = $bindable(), versions, tags, ondone }: { selected: string[]; versions: (uuid: string) => number; tags: { uuid: string; display: string }[]; ondone: () => void } = $props();
  let tag = $state('');
  let stage = $state('');
  let busy = $state(false);
  const STAGES = ['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled'];
  async function go(body: Record<string, unknown>, ok: string): Promise<void> {
    busy = true;
    try {
      const r = await contentApi.bulk(body);
      const skipped = Array.isArray(r.skipped) ? r.skipped.length : 0;
      toasts.push(skipped ? `${ok} ${m.ed_bulk_skipped({ n: skipped })}` : ok, 'success');
      selected = [];
      ondone();
    } catch (e) {
      toasts.push(errorText(e), 'error', 8000);
    } finally {
      busy = false;
    }
  }
  const sel = 'h-8 rounded-card border border-line bg-surface px-2 text-sm';
</script>

{#if selected.length}
  <div class="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface-muted p-2 text-sm" role="region" aria-label={m.ed_bulk_label()} data-testid="bulk-bar">
    <span class="font-medium text-strong">{m.ed_bulk_count({ n: selected.length })}</span>
    <Button size="sm" variant="danger" disabled={busy} onclick={() => go({ action: 'trash', items: selected.map((uuid) => ({ uuid, row_version: versions(uuid) })) }, m.ed_bulk_trashed({ n: selected.length }))}>{m.ed_trash()}</Button>
    <label class="sr-only" for="bulk-tag">{m.ed_bulk_tag()}</label>
    <select id="bulk-tag" class={sel} bind:value={tag}><option value="">{m.ed_bulk_tag()}</option>{#each tags as tg (tg.uuid)}<option value={tg.uuid}>{tg.display}</option>{/each}</select>
    <Button size="sm" variant="outline" disabled={busy || !tag} onclick={() => go({ action: 'tag', uuids: selected, tag_uuid: tag }, m.ed_bulk_tagged())}>{m.ed_bulk_apply_tag()}</Button>
    <label class="sr-only" for="bulk-stage">{m.ed_bulk_stage()}</label>
    <select id="bulk-stage" class={sel} bind:value={stage}><option value="">{m.ed_bulk_stage()}</option>{#each STAGES as s (s)}<option value={s}>{t(`ed_stage_${s}`)}</option>{/each}</select>
    <Button size="sm" variant="outline" disabled={busy || !stage} onclick={() => go({ action: 'stage', uuids: selected, stage_code: stage }, m.ed_bulk_staged())}>{m.ed_bulk_apply_stage()}</Button>
    <Button size="sm" variant="ghost" onclick={() => (selected = [])}>{m.ed_bulk_clear()}</Button>
  </div>
{/if}
