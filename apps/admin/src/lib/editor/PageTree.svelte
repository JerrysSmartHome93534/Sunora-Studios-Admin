<script lang="ts">
  // The page tree for one site and content locale: drag to reorder and re-parent (move API; tree rules and 409s are
  // explained, then the tree reloads), copy with or without children, bulk actions, create.
  import DropdownMenu from '#lib/components/ui/DropdownMenu.svelte';
  import MoreHorizontal from '@lucide/svelte/icons/ellipsis';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import Skeleton from '#lib/components/ui/Skeleton.svelte';
  import FileText from '@lucide/svelte/icons/file-text';
  import { m } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import BulkBar from './BulkBar.svelte';
  import { contentApi } from './content-api.ts';
  import { errorText } from './errors.ts';
  import TreeZone from './TreeZone.svelte';
  import type { TreeNode } from './types.ts';

  let { site, locale, href, tree = $bindable([]), oncreatechild }: { site: string; locale: string; href: (uuid: string) => string; tree?: TreeNode[]; oncreatechild: (parent: string) => void } = $props();
  let loading = $state(true);
  let error = $state<string | null>(null);
  let selected = $state<string[]>([]);
  let tags = $state<{ uuid: string; display: string }[]>([]);
  let moveError = $state('');

  const index = $derived.by(() => {
    const map = new Map<string, TreeNode>();
    const walk = (ns: TreeNode[]) => ns.forEach((n) => (map.set(n.uuid, n), walk(n.children)));
    walk(tree);
    return map;
  });

  export async function load(): Promise<void> {
    loading = true;
    try {
      tree = (await contentApi.tree(site, locale)).tree;
      error = null;
    } catch (e) {
      error = errorText(e);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void site;
    void locale;
    selected = [];
    void load();
    contentApi.tags(site, locale).then((t) => (tags = t), () => (tags = []));
  });

  async function drop(uuid: string, parent: string | null, before: string | null): Promise<void> {
    const n = index.get(uuid);
    if (!n) return;
    try {
      const r = await contentApi.move(uuid, n.row_version, parent, before);
      moveError = '';
      if (r.changed) toasts.push(m.ed_tree_moved({ title: n.title }), 'success');
    } catch (e) {
      moveError = m.ed_tree_move_failed({ title: n.title, reason: errorText(e) });
    }
    await load();
  }
  async function copy(n: TreeNode, withChildren: boolean): Promise<void> {
    try {
      const r = await contentApi.copy(n.uuid, withChildren);
      toasts.push(m.ed_tree_copied({ n: r.items.length }), 'success');
      await load();
    } catch (e) {
      toasts.push(errorText(e), 'error', 8000);
    }
  }
</script>

{#snippet actions(n: TreeNode)}
  <DropdownMenu
    label={m.ed_tree_actions({ title: n.title })}
    items={[
      { label: m.ed_open(), href: href(n.uuid) },
      { label: m.ed_tree_add_child(), onselect: () => oncreatechild(n.uuid), disabled: n.kind === 'landing' && false },
      { label: m.ed_tree_copy(), onselect: () => copy(n, false), disabled: n.kind === 'home' },
      { label: m.ed_tree_copy_children(), onselect: () => copy(n, true), disabled: n.kind === 'home' || !n.children.length },
    ]}
  >
    {#snippet trigger(props)}
      <button type="button" {...props} class="rounded-card p-1 text-muted hover:bg-surface-muted hover:text-strong"><MoreHorizontal class="size-4" aria-hidden="true" /></button>
    {/snippet}
  </DropdownMenu>
{/snippet}

<BulkBar bind:selected versions={(u) => index.get(u)?.row_version ?? 1} {tags} ondone={load} />
{#if moveError}<p class="mb-3 rounded-card border border-danger bg-danger-soft px-3 py-2 text-sm text-danger-text" role="alert" data-testid="move-error">{moveError}</p>{/if}
{#if error}
  <LoadError detail={error} onretry={load} />
{:else if loading && !tree.length}
  <Skeleton class="h-40 w-full" />
{:else if !tree.length}
  <Empty icon={FileText} title={m.ed_tree_empty()} hint={m.ed_tree_empty_hint()} />
{:else}
  <p class="mb-2 text-sm text-muted">{m.ed_tree_hint()}</p>
  <div data-testid="page-tree"><TreeZone nodes={tree} parent={null} bind:selected {href} {actions} ondrop={drop} /></div>
{/if}
