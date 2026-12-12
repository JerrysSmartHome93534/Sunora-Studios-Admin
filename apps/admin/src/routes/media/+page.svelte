<script lang="ts">
  import { untrack } from 'svelte';
  import ImageIcon from '@lucide/svelte/icons/image';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import List from '@lucide/svelte/icons/list';
  import Upload from '@lucide/svelte/icons/upload';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import { formatBytes } from '#lib/audience/image-plan.ts';
  import MediaDetail from '#lib/audience/MediaDetail.svelte';
  import MediaThumb from '#lib/audience/MediaThumb.svelte';
  import type { MediaEntry } from '#lib/audience/types.ts';
  import UploadDialog from '#lib/audience/UploadDialog.svelte';

  const locale = getLocale();
  let items = $state<MediaEntry[]>([]);
  let next = $state<string | null>(null);
  let loading = $state(true);
  let more = $state(false);
  let error = $state<string | null>(null);
  let q = $state('');
  let kind = $state('all');
  let trashed = $state(false);
  let view = $state<'grid' | 'list'>('grid');
  let uploadOpen = $state(false);
  let openId = $state<string | null>(null);

  const kindOptions = $derived([
    { value: 'all', label: m.au_kind_all() },
    { value: 'image', label: m.au_kind_image() },
    { value: 'document', label: m.au_kind_document() },
  ]);

  let seq = 0;
  async function load(append = false): Promise<void> {
    const mine = ++seq;
    if (append) more = true;
    else loading = true;
    error = null;
    try {
      const r = await api.get<{ items: MediaEntry[]; next_cursor: string | null }>('/api/media', { q: q.trim(), kind: kind === 'all' ? null : kind, trashed: trashed ? 1 : null, limit: 36, cursor: append ? next : null });
      if (mine !== seq) return;
      items = append ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
    } catch (e) {
      if (mine === seq && !(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      if (mine === seq) {
        loading = false;
        more = false;
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void [q, kind, trashed];
    untrack(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    });
    return () => clearTimeout(timer);
  });

  const altOf = (i: MediaEntry): string => i.alt[locale] || i.alt[scope.locale] || Object.values(i.alt)[0] || '';
  const when = (iso: string): string => new Date(iso).toLocaleDateString(locale);
  const filtered = $derived(q.trim() !== '' || kind !== 'all' || trashed);
</script>

<PageHead title={t('sec_media')} lede={t('help_media')}>
  {#snippet actions()}<Button onclick={() => (uploadOpen = true)} data-testid="upload-open"><Upload class="size-4" aria-hidden="true" />{m.au_upload()}</Button>{/snippet}
</PageHead>
<HelpNote id="media">
  <p>{m.au_media_help_1()}</p>
  <p>{m.au_media_help_2()}</p>
  <p>{m.au_media_help_3()}</p>
</HelpNote>

<form class="mb-4 flex flex-wrap items-center gap-2" role="search" onsubmit={(e) => (e.preventDefault(), void load())}>
  <Input type="search" bind:value={q} placeholder={m.au_search_media()} aria-label={m.au_search_media()} class="w-64 max-w-full" data-testid="media-q" />
  <Select bind:value={kind} options={kindOptions} label={m.au_kind()} />
  <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={trashed} data-testid="media-trashed" />{m.au_show_trash()}</label>
  <div class="ml-auto flex gap-1" role="group" aria-label={m.au_view()}>
    <button type="button" class="rounded-card border border-line p-2 aria-pressed:border-ring aria-pressed:bg-surface-muted" aria-pressed={view === 'grid'} aria-label={m.au_view_grid()} onclick={() => (view = 'grid')} data-testid="view-grid"><LayoutGrid class="size-4" aria-hidden="true" /></button>
    <button type="button" class="rounded-card border border-line p-2 aria-pressed:border-ring aria-pressed:bg-surface-muted" aria-pressed={view === 'list'} aria-label={m.au_view_list()} onclick={() => (view = 'list')} data-testid="view-list"><List class="size-4" aria-hidden="true" /></button>
  </div>
</form>

{#if error && !items.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !items.length}
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" role="status" aria-label={m.loading()}>
    {#each Array(8) as _, i (i)}<div class="aspect-square animate-pulse rounded-card bg-surface-muted"></div>{/each}
  </div>
{:else if !items.length}
  {#if filtered}
    <Empty icon={ImageIcon} title={m.au_media_none_found()} hint={m.au_media_none_found_hint()} />
  {:else}
    <Empty icon={ImageIcon} title={m.au_media_empty()} hint={m.au_media_empty_hint()}><Button onclick={() => (uploadOpen = true)}>{m.au_upload()}</Button></Empty>
  {/if}
{:else if view === 'grid'}
  <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" data-testid="media-grid">
    {#each items as i (i.media_uuid)}
      {@const caption = i.kind === 'image' ? altOf(i) || m.au_no_alt() : formatBytes(i.size_bytes)}
      <li>
        <button type="button" class="group flex w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-left hover:border-ring focus-visible:outline-2 focus-visible:outline-ring" onclick={() => (openId = i.media_uuid)} data-testid="media-card" data-media={i.media_uuid} data-name={i.original_filename}>
          <span class="block aspect-square overflow-hidden bg-surface-muted"><MediaThumb item={i} /></span>
          <span class="flex min-w-0 flex-col px-2 py-1.5">
            <span class="truncate text-sm font-medium text-strong" title={i.original_filename}>{i.original_filename}</span>
            <span class="truncate text-xs text-muted" title={caption}>{caption}</span>
          </span>
        </button>
      </li>
    {/each}
  </ul>
{:else}
  <Table caption={m.au_media_table()}>
    <thead><tr><th class="w-16"><span class="sr-only">{m.au_preview()}</span></th><th>{m.au_col_name()}</th><th>{m.au_col_alt()}</th><th>{m.au_f_type()}</th><th class="text-right">{m.au_f_size()}</th><th>{m.au_f_added()}</th></tr></thead>
    <tbody data-testid="media-rows">
      {#each items as i (i.media_uuid)}
        <tr data-media={i.media_uuid}>
          <td><span class="block size-12 overflow-hidden rounded-card"><MediaThumb item={i} /></span></td>
          <td><button type="button" class="text-left font-medium text-accent underline" onclick={() => (openId = i.media_uuid)} data-testid="media-row-open">{i.original_filename}</button></td>
          <td class="max-w-xs truncate text-muted" title={i.kind === 'image' ? altOf(i) || m.au_no_alt() : undefined}>{i.kind === 'image' ? altOf(i) || m.au_no_alt() : '—'}</td>
          <td><Badge>{i.kind === 'image' ? m.au_kind_image() : m.au_kind_document()}</Badge></td>
          <td class="text-right tabular-nums">{formatBytes(i.size_bytes)}</td>
          <td class="text-xs text-muted">{when(i.created_at_utc)}</td>
        </tr>
      {/each}
    </tbody>
  </Table>
{/if}
{#if next}
  <div class="mt-4 flex justify-center"><Button variant="outline" disabled={more} onclick={() => load(true)} data-testid="media-more">{m.au_load_more()}</Button></div>
{/if}

<UploadDialog bind:open={uploadOpen} onuploaded={() => void load()} />
<MediaDetail bind:uuid={openId} onchanged={() => void load()} />
