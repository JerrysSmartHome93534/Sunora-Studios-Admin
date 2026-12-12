<script lang="ts">
  // The body of /pages. ?item=<uuid> opens the editor, ?view=trash the trash; otherwise the page tree. Site and
  // locale come from the shell switchers. Entries (blog, portfolio...) live in EntriesSection.svelte.
  import { untrack } from 'svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { takeCreateFlag } from '#lib/create-flag.ts';
  import { m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import CreateDialog from './CreateDialog.svelte';
  import ItemEditor from './ItemEditor.svelte';
  import PageTree from './PageTree.svelte';
  import { SECTION_KINDS, SECTION_ROUTE, workingScope, type SectionId } from './section.ts';
  import TrashView from './TrashView.svelte';
  import type { TreeNode } from './types.ts';

  let { section }: { section: SectionId } = $props();
  const itemId = $derived(page.url.searchParams.get('item'));
  const view = $derived(page.url.searchParams.get('view'));
  const scope = $derived(workingScope(session.data?.sites ?? [], context.site, context.locale));
  const kinds = $derived(SECTION_KINDS[section]);
  let creating = $state(false);
  let createParent = $state<string | null>(null);
  let tree = $state<TreeNode[]>([]);
  $effect(() => {
    if (takeCreateFlag(page.url)) untrack(() => ((createParent = null), (creating = true)));
  });

  const withParams = (params: Record<string, string | null>): string => {
    const u = new URL(page.url.href);
    for (const [k, v] of Object.entries(params)) {
      if (v === null) u.searchParams.delete(k);
      else u.searchParams.set(k, v);
    }
    return `${u.pathname}${u.search}`;
  };
  const href = (uuid: string) => withParams({ item: uuid, view: null });
  const listHref = $derived(context.href(SECTION_ROUTE[section]));
</script>

{#if itemId}
  {#key itemId}<ItemEditor uuid={itemId} backHref={listHref} />{/key}
{:else}
  <PageHead title={t(`sec_${section}`)} lede={view === 'trash' ? m.ed_trash_lede() : t(`help_${section}`)}>
    {#snippet actions()}
      {#if view === 'trash'}
        <Button variant="outline" onclick={() => goto(withParams({ view: null }))}>{m.ed_back_to_list()}</Button>
      {:else}
        <Button variant="outline" onclick={() => goto(withParams({ view: 'trash' }))} data-testid="open-trash"><Trash class="size-4" aria-hidden="true" />{m.ed_trash_view()}</Button>
        <Button onclick={() => ((createParent = null), (creating = true))} data-testid="create-item"><Plus class="size-4" aria-hidden="true" />{m.ed_create_new({ kind: t(`ed_kind_${kinds.includes('page') ? 'page' : kinds[0]}`) })}</Button>
      {/if}
    {/snippet}
  </PageHead>
  <p class="mb-3 text-sm text-muted">{m.ed_scope({ site: scope.site, locale: scope.locale.toUpperCase() })}</p>
  {#if view === 'trash'}
    <TrashView site={scope.site} locale={scope.locale} {kinds} />
  {:else}
    <PageTree site={scope.site} locale={scope.locale} {href} bind:tree oncreatechild={(p) => ((createParent = p), (creating = true))} />
  {/if}
  <CreateDialog bind:open={creating} {kinds} site={scope.site} locale={scope.locale} parents={tree} parent={createParent} oncreated={(u) => goto(href(u))} />
{/if}
