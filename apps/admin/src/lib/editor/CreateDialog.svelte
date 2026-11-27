<script lang="ts">
  // New item: title, kind (from the section's kinds), optional parent for tree kinds; entries go into `collection`.
  // Opens the editor on success.
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { kindSpec } from '@tpl/core/kinds';
  import { m, t } from '#lib/i18n.ts';
  import { contentApi } from './content-api.ts';
  import { errorText } from './errors.ts';
  import type { TreeNode } from './types.ts';

  let { open = $bindable(false), kinds, site, locale, parents = [], parent = null, collection = null, oncreated }: { open?: boolean; kinds: readonly string[]; site: string; locale: string; parents?: TreeNode[]; parent?: string | null; collection?: string | null; oncreated: (uuid: string) => void } = $props();
  let title = $state('');
  let kind = $state('');
  let parentUuid = $state('');
  let error = $state('');
  let busy = $state(false);
  const flat = (ns: TreeNode[], d = 0): { uuid: string; label: string; kind: string }[] => ns.flatMap((n) => [{ uuid: n.uuid, label: `${'— '.repeat(d)}${n.title}`, kind: n.kind }, ...flat(n.children, d + 1)]);
  const choices = $derived(flat(parents).filter((p) => (kindSpec(kind)?.parents as readonly string[] | undefined)?.includes(p.kind)));
  $effect(() => {
    if (open) {
      title = '';
      error = '';
      kind = kinds.includes('page') ? 'page' : kinds[0]!;
      parentUuid = parent ?? '';
    }
  });
  async function create(): Promise<void> {
    busy = true;
    try {
      const it = collection ? await contentApi.create({ site, locale, collection, title }) : await contentApi.create({ site, locale, kind, title, parent_uuid: parentUuid || null });
      open = false;
      oncreated(it.uuid);
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title={m.ed_create_title()} description={m.ed_create_hint({ site, locale: locale.toUpperCase() })}>
  <form class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), void create())}>
    <label class="text-sm font-medium text-strong">{m.ed_f_title()}<Input bind:value={title} required maxlength={300} data-testid="create-title" /></label>
    {#if kinds.length > 1}
      <label class="text-sm font-medium text-strong">{m.ed_create_kind()}
        <select class="h-9 w-full rounded-card border border-line bg-surface px-2 text-sm" bind:value={kind}>{#each kinds as k (k)}<option value={k}>{t(`ed_kind_${k}`)}</option>{/each}</select>
      </label>
    {/if}
    {#if parents.length && (kindSpec(kind)?.parents.length ?? 0) > 0}
      <label class="text-sm font-medium text-strong">{m.ed_create_parent()}
        <select class="h-9 w-full rounded-card border border-line bg-surface px-2 text-sm" bind:value={parentUuid}><option value="">{m.ed_create_top()}</option>{#each choices as c (c.uuid)}<option value={c.uuid}>{c.label}</option>{/each}</select>
      </label>
    {/if}
    {#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
    <div class="flex justify-end gap-2"><Button variant="outline" onclick={() => (open = false)}>{m.ed_cancel()}</Button><Button type="submit" disabled={busy || !title.trim()} data-testid="create-submit">{m.ed_create()}</Button></div>
  </form>
</Dialog>
