<script lang="ts">
  import { untrack } from 'svelte';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Puzzle from '@lucide/svelte/icons/puzzle';
  import { page } from '$app/state';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { takeCreateFlag } from '#lib/create-flag.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { editorHref } from '#lib/structure/editorLink.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import SnippetBlocks from '#lib/structure/SnippetBlocks.svelte';
  import { blockProblem, cleanBlocks, fillDefaults, FORM_TYPES, newBlock, type Block } from '#lib/structure/snippetBlocks.ts';
  import type { Snippet, SnippetUsage } from '#lib/structure/types.ts';

  const locale = getLocale();
  let snippets = $state<Snippet[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      snippets = (await api.get<{ snippets: Snippet[] }>('/api/snippets', { site: scope.site, locale: scope.locale })).snippets;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  let key = $state('');
  $effect(() => {
    const k = scope.key;
    untrack(() => {
      if (scope.ready && k !== key) {
        key = k;
        editing = null;
        void load();
      }
    });
  });

  // --- new snippet
  let newOpen = $state(false);
  $effect(() => {
    if (takeCreateFlag(page.url)) newOpen = true;
  });
  let nName = $state('');
  async function create(): Promise<void> {
    if (!nName.trim()) return;
    busy = true;
    try {
      const r = await api.post<{ snippet: Snippet }>('/api/snippets', { site: scope.site, locale: scope.locale, display: nName.trim(), blocks: [] });
      newOpen = false;
      nName = '';
      await load();
      await edit(r.snippet);
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }

  // --- editor
  let editing = $state<Snippet | null>(null);
  let eName = $state('');
  let eBlocks = $state<Block[]>([]);
  let usage = $state<SnippetUsage[] | null>(null);
  let addType = $state('rich_text');
  const typeOptions = $derived(FORM_TYPES.map((x) => ({ value: x, label: t(`sx_block_${x}`) })));
  const incomplete = $derived(eBlocks.some((b) => blockProblem(b) !== null));

  async function edit(s: Snippet): Promise<void> {
    const full = (await api.get<{ snippet: Snippet }>(`/api/snippets/${s.uuid}`).catch((e) => (report(e), null)))?.snippet;
    if (!full) return;
    editing = full;
    eName = full.display;
    eBlocks = fillDefaults(structuredClone($state.snapshot(full.blocks)) as unknown as Block[]);
    usage = null;
    try {
      usage = (await api.get<{ usage: SnippetUsage[] }>(`/api/snippets/${s.uuid}/usage`)).usage;
    } catch (e) {
      report(e);
    }
  }
  async function save(): Promise<void> {
    if (!editing || !eName.trim() || incomplete) return;
    busy = true;
    try {
      await api.patch(`/api/snippets/${editing.uuid}`, { row_version: editing.row_version, display: eName.trim(), blocks: cleanBlocks($state.snapshot(eBlocks) as Block[]) });
      toasts.push(m.sx_snippet_saved({ count: usage?.length ?? 0 }), 'success');
      const uuid = editing.uuid;
      await load();
      const fresh = snippets.find((x) => x.uuid === uuid);
      if (fresh) await edit(fresh);
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }
  let delOpen = $state(false);
  async function remove(): Promise<void> {
    if (!editing) return;
    busy = true;
    try {
      await api.delete(`/api/snippets/${editing.uuid}?row_version=${editing.row_version}`);
      delOpen = false;
      editing = null;
      toasts.push(m.sx_deleted(), 'success');
      await load();
    } catch (e) {
      report(e);
      delOpen = false;
    } finally {
      busy = false;
    }
  }
  const when = (iso: string): string => new Date(iso).toLocaleString(locale);
</script>

<PageHead title={t('sec_snippets')} lede={t('help_snippets')}>
  {#snippet actions()}<Button onclick={() => (newOpen = true)} data-testid="new-snippet"><Plus class="size-4" aria-hidden="true" />{m.sx_snippet_new()}</Button>{/snippet}
</PageHead>
<HelpNote id="snippets">
  <p>{m.sx_snippet_help_1()}</p>
  <p>{m.sx_snippet_help_2()}</p>
</HelpNote>
<ScopeNote />

{#if error && !snippets.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !snippets.length}
  <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else}
  <div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
    <div>
      {#if !snippets.length}
        <Empty icon={Puzzle} title={m.sx_snippet_empty()} hint={m.sx_snippet_empty_hint()} />
      {:else}
        <Table caption={t('sec_snippets')}>
          <thead><tr><th>{m.sx_col_name()}</th><th class="text-right">{m.sx_col_uses()}</th><th>{m.sx_col_modified()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
          <tbody data-testid="snippet-rows">
            {#each snippets as s (s.uuid)}
              <tr data-snippet={s.display} class={editing?.uuid === s.uuid ? 'bg-surface-muted' : ''}>
                <td class="font-medium text-strong">{s.display}</td>
                <td class="text-right tabular-nums" data-testid="uses">{s.uses ?? 0}</td>
                <td class="text-xs text-muted">{when(s.modified_at)}</td>
                <td class="text-right"><Button variant="ghost" size="icon" aria-label={m.sx_edit_named({ name: s.display })} onclick={() => edit(s)} data-testid="edit-snippet"><Pencil class="size-4" aria-hidden="true" /></Button></td>
              </tr>
            {/each}
          </tbody>
        </Table>
      {/if}
    </div>

    {#if editing}
      <Card class="flex flex-col gap-4" data-testid="snippet-editor">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold text-strong">{m.sx_snippet_editing({ name: editing.display })}</h2>
          <Badge tone="warn">{m.sx_snippet_live_warning()}</Badge>
        </div>
        <Field label={m.sx_col_name()} id="sn-name"><Input id="sn-name" bind:value={eName} maxlength={200} data-testid="snippet-name" /></Field>
        <SnippetBlocks bind:blocks={eBlocks} />
        <div class="flex flex-wrap items-center gap-2">
          <Select label={m.sx_snippet_block_type()} options={typeOptions} bind:value={addType} />
          <Button variant="outline" onclick={() => (eBlocks = [...eBlocks, newBlock(addType)])} data-testid="add-block"><Plus class="size-4" aria-hidden="true" />{m.sx_snippet_add_block()}</Button>
        </div>
        <section aria-labelledby="usage-h" data-testid="snippet-usage">
          <h3 id="usage-h" class="mb-1 text-sm font-semibold text-strong">{usage === null ? m.sx_snippet_usage_loading() : m.sx_snippet_usage({ count: usage.length })}</h3>
          {#if usage && !usage.length}<p class="text-sm text-muted">{m.sx_snippet_usage_none()}</p>{/if}
          {#if usage?.length}
            <ul class="flex flex-col gap-1 text-sm">
              {#each usage as u (u.uuid)}
                <li><a class="text-accent underline" href={context.href(editorHref(u.kind, u.uuid, u.collection))}>{u.title}</a> <span class="text-xs text-muted">{u.path} · {u.status}</span></li>
              {/each}
            </ul>
          {/if}
        </section>
        <div class="flex justify-between gap-2">
          <Button variant="danger" onclick={() => (delOpen = true)}>{m.sx_delete()}</Button>
          <Button disabled={busy || !eName.trim() || incomplete} onclick={save} data-testid="snippet-save">{m.sx_save()}</Button>
        </div>
      </Card>
    {/if}
  </div>
{/if}

<Dialog bind:open={newOpen} title={m.sx_snippet_new()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void create();
    }}
  >
    <Field label={m.sx_col_name()} id="ns-name"><Input id="ns-name" bind:value={nName} maxlength={200} required data-testid="new-snippet-name" /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (newOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !nName.trim()} data-testid="new-snippet-ok">{m.sx_create()}</Button>
    </div>
  </form>
</Dialog>
<ConfirmDialog bind:open={delOpen} title={m.sx_snippet_delete_title()} confirmLabel={m.sx_delete()} danger {busy} onconfirm={remove}><p>{m.sx_snippet_delete_body({ name: editing?.display ?? '', count: usage?.length ?? 0 })}</p></ConfirmDialog>
