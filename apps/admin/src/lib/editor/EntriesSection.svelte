<script lang="ts">
  // /entries/<collection>[/<uuid>]: one screen per collection (site.config.jsonc collections[], named in the menu by
  // its label). With a uuid it is the item editor; ?view=trash shows the collection's trash; otherwise its list.
  // The collection fixes the site; the locale comes from the shell switcher when that site has it.
  import Plus from '@lucide/svelte/icons/plus';
  import Trash from '@lucide/svelte/icons/trash-2';
  import FileQuestion from '@lucide/svelte/icons/file-question';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import Empty from '#lib/components/shell/Empty.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import CreateDialog from './CreateDialog.svelte';
  import EntryList from './EntryList.svelte';
  import ItemEditor from './ItemEditor.svelte';
  import { workingScope } from './section.ts';
  import TrashView from './TrashView.svelte';

  let { code, uuid = null }: { code: string; uuid?: string | null } = $props();
  const collection = $derived(session.data?.collections?.find((c) => c.code === code) ?? null);
  const view = $derived(page.url.searchParams.get('view'));
  const scope = $derived(workingScope(session.data?.sites ?? [], collection?.site ?? context.site, context.locale));
  let creating = $state(false);
  const listHref = $derived(context.href(`/entries/${code}`));
  const href = (u: string) => context.href(`/entries/${code}/${u}`);
  const withView = (v: string | null): string => {
    const u = new URL(page.url.href);
    if (v) u.searchParams.set('view', v);
    else u.searchParams.delete('view');
    return `${u.pathname}${u.search}`;
  };
</script>

{#if uuid}
  {#key uuid}<ItemEditor {uuid} backHref={listHref} />{/key}
{:else if !collection}
  {#if session.data}
    <PageHead title={m.not_found_title()} />
    <Empty icon={FileQuestion} title={m.ed_entries_unknown({ code })} hint={m.ed_entries_unknown_hint()} />
  {/if}
{:else}
  <PageHead title={collection.label} lede={view === 'trash' ? m.ed_trash_lede() : t(`ed_entries_lede_${collection.list_style}`)}>
    {#snippet actions()}
      {#if view === 'trash'}
        <Button variant="outline" onclick={() => goto(withView(null))}>{m.ed_back_to_list()}</Button>
      {:else}
        <Button variant="outline" onclick={() => goto(withView('trash'))} data-testid="open-trash"><Trash class="size-4" aria-hidden="true" />{m.ed_trash_view()}</Button>
        <Button onclick={() => (creating = true)} data-testid="create-item"><Plus class="size-4" aria-hidden="true" />{m.ed_entries_new({ label: collection.label })}</Button>
      {/if}
    {/snippet}
  </PageHead>
  <p class="mb-3 text-sm text-muted">{m.ed_scope({ site: scope.site, locale: scope.locale.toUpperCase() })}</p>
  {#if view === 'trash'}
    <TrashView site={scope.site} locale={scope.locale} kinds={['entry']} collection={collection.code} />
  {:else}
    {#key `${scope.site}/${scope.locale}/${collection.code}`}<EntryList site={scope.site} locale={scope.locale} {collection} {href} />{/key}
  {/if}
  <CreateDialog bind:open={creating} kinds={['entry']} site={scope.site} locale={scope.locale} collection={collection.code} oncreated={(u) => goto(href(u))} />
{/if}
