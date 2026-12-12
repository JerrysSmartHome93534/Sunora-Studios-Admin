<script lang="ts">
  // One collection's entries, laid out by its list style: feed (newest first, dated), by_year (year headings),
  // grid (picture cards), curated (drag order: drag, or the move buttons; one row changes per move). A collection
  // that uses the event date field shows Upcoming above the rest. Filters and bulk actions for every style but curated.
  import { dndzone, type DndEvent } from 'svelte-dnd-action';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Bot from '@lucide/svelte/icons/bot';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Newspaper from '@lucide/svelte/icons/newspaper';
  import type { CollectionInfo } from '@tpl/core/collections';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { mediaUrl } from '#lib/media-url.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import BulkBar from './BulkBar.svelte';
  import { contentApi } from './content-api.ts';
  import { dropMove, entryGroups, localToday } from './entries.ts';
  import { errorText } from './errors.ts';
  import type { ItemSummary, MediaRow } from './types.ts';

  let { site, locale, collection, href }: { site: string; locale: string; collection: CollectionInfo; href: (uuid: string) => string } = $props();
  const curated = $derived(collection.list_style === 'curated');
  let status = $state('');
  let tag = $state('');
  let author = $state('');
  let q = $state('');
  let items = $state<ItemSummary[]>([]);
  let next = $state<string | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);
  let moving = $state(false);
  let selected = $state<string[]>([]);
  let tags = $state<{ uuid: string; display: string }[]>([]);
  let authors = $state<{ uuid: string; display_name: string }[]>([]);
  let media = $state<MediaRow[]>([]);
  /** The curated list as svelte-dnd-action wants it (items need an `id`). */
  let dragged = $state<(ItemSummary & { id: string })[]>([]);

  async function load(more = false): Promise<void> {
    loading = true;
    try {
      const r = curated
        ? await contentApi.list({ site, locale, collection: collection.code, order: 'manual', limit: 500 })
        : await contentApi.list({ site, locale, collection: collection.code, status, tag, author, q, limit: 100, cursor: more ? next : null });
      items = more ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
      dragged = items.map((i) => ({ ...i, id: i.uuid }));
      error = null;
    } catch (e) {
      error = errorText(e);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void [site, locale, collection.code, status, tag, author];
    selected = [];
    void load();
  });
  $effect(() => {
    contentApi.tags(site, locale, collection.code).then((x) => (tags = x), () => (tags = []));
    contentApi.authors(site).then((x) => (authors = x), () => (authors = []));
    if (collection.fields.includes('cover_image')) contentApi.media('').then((x) => (media = x), () => (media = []));
  });

  const groups = $derived(entryGroups(collection.list_style, collection.fields, items, localToday()));
  const heading = (g: (typeof groups)[number]): string =>
    g.heading.kind === 'upcoming' ? m.ed_entries_upcoming() : g.heading.kind === 'past' ? m.ed_entries_past() : g.heading.kind === 'year' ? (g.heading.year === null ? m.ed_entries_undated() : String(g.heading.year)) : '';
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(getLocale()) : '');
  const day = (d: unknown) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString(getLocale(), { timeZone: 'UTC' }) : '');
  /** The date a row shows: event date, else first publish, else last change. */
  const dateText = (it: ItemSummary) => day(it.fields.event_date) || when(it.first_published_at ?? it.published_at) || when(it.modified_at);
  const coverUrl = (it: ItemSummary): string | null => {
    const u = typeof it.fields.cover_image === 'string' ? it.fields.cover_image : '';
    const row = u ? media.find((x) => x.media_uuid === u) : undefined;
    return row ? mediaUrl(row, 640, session.data?.media_host ?? null) : null;
  };
  const sel = 'h-9 rounded-card border border-line bg-surface px-2 text-sm';

  async function move(uuid: string, before: string | null): Promise<void> {
    const it = items.find((i) => i.uuid === uuid);
    if (!it) return;
    moving = true;
    try {
      await contentApi.position(uuid, it.row_version, before);
      toasts.push(m.ed_entries_moved({ title: it.title }), 'success');
    } catch (e) {
      toasts.push(errorText(e), 'error', 8000);
    } finally {
      moving = false;
      await load();
    }
  }
  function consider(e: CustomEvent<DndEvent<ItemSummary & { id: string }>>): void {
    dragged = e.detail.items;
  }
  function finalize(e: CustomEvent<DndEvent<ItemSummary & { id: string }>>): void {
    dragged = e.detail.items;
    const mv = dropMove(items.map((i) => i.uuid), dragged.map((i) => i.uuid));
    if (mv) void move(mv.uuid, mv.before_uuid);
  }
  /** Keyboard / button move by one place. */
  function step(i: number, by: -1 | 1): void {
    const order = items.map((x) => x.uuid);
    const j = i + by;
    if (j < 0 || j >= order.length) return;
    const [u] = order.splice(i, 1);
    order.splice(j, 0, u!);
    void move(u!, order[j + 1] ?? null);
  }
</script>

{#snippet badges(it: ItemSummary)}
  <Badge tone={it.status === 'published' ? 'ok' : 'neutral'}>{t(`ed_status_${it.status}`)}</Badge>
  {#if it.has_pending_draft}<Badge tone="warn">{m.ed_pending()}</Badge>{/if}
  {#if it.assistant_touched}<Badge tone="warn" class="gap-1"><Bot class="size-3" aria-hidden="true" />{m.ed_assistant_edited()}</Badge>{/if}
{/snippet}

{#if !curated}
  <form class="mb-3 flex flex-wrap items-end gap-2" onsubmit={(e) => (e.preventDefault(), void load())} role="search">
    <label class="text-sm">{m.ed_filter_status()}<br /><select class={sel} bind:value={status} data-testid="filter-status">
        <option value="">{m.ed_filter_any()}</option>
        {#each ['draft', 'published', 'unpublished', 'pending', 'scheduled'] as s (s)}<option value={s}>{t(`ed_status_${s}`)}</option>{/each}
      </select></label>
    <label class="text-sm">{m.ed_f_tags()}<br /><select class={sel} bind:value={tag}><option value="">{m.ed_filter_any()}</option>{#each tags as x (x.uuid)}<option value={x.uuid}>{x.display}</option>{/each}</select></label>
    <label class="text-sm">{m.ed_f_authors()}<br /><select class={sel} bind:value={author}><option value="">{m.ed_filter_any()}</option>{#each authors as x (x.uuid)}<option value={x.uuid}>{x.display_name}</option>{/each}</select></label>
    <label class="text-sm">{m.ed_search()}<br /><Input bind:value={q} class="w-56" /></label>
    <Button type="submit" variant="outline">{m.ed_search()}</Button>
  </form>
  <BulkBar bind:selected versions={(u) => items.find((i) => i.uuid === u)?.row_version ?? 1} {tags} ondone={() => load()} />
{:else}
  <p class="mb-3 text-sm text-muted">{m.ed_entries_curated_hint()}</p>
{/if}

{#if error}
  <LoadError detail={error} onretry={() => load()} />
{:else if !loading && !items.length}
  <Empty icon={Newspaper} title={m.ed_list_empty()} hint={m.ed_list_empty_hint()} />
{:else if curated}
  <ol class="flex flex-col gap-1.5" aria-label={collection.label} aria-busy={moving} data-testid="curated-list" use:dndzone={{ items: dragged, flipDurationMs: 100, type: `entries-${collection.code}`, dragDisabled: moving, dropTargetStyle: {} }} onconsider={consider} onfinalize={finalize}>
    {#each dragged as it, i (it.id)}
      <li class="flex items-center gap-2 rounded-card border border-line bg-surface px-2 py-2" data-entry={it.uuid} data-title={it.title}>
        <GripVertical class="size-4 shrink-0 cursor-grab text-muted" aria-hidden="true" />
        <span class="w-6 text-right text-xs text-muted">{i + 1}</span>
        <a class="min-w-0 flex-1 font-medium text-strong hover:underline" href={href(it.uuid)}>{it.title}</a>
        {@render badges(it)}
        <Button variant="ghost" size="icon" disabled={moving || i === 0} onclick={() => step(i, -1)} aria-label={m.ed_entries_move_up({ title: it.title })}><ArrowUp class="size-4" aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" disabled={moving || i === dragged.length - 1} onclick={() => step(i, 1)} aria-label={m.ed_entries_move_down({ title: it.title })}><ArrowDown class="size-4" aria-hidden="true" /></Button>
      </li>
    {/each}
  </ol>
{:else}
  <div class="flex flex-col gap-5" data-testid="entry-list" data-style={collection.list_style}>
    {#each groups as g (g.key)}
      <section data-group={g.key} aria-label={heading(g) || collection.label}>
        {#if g.pastStart}<h2 class="mb-2 text-base font-semibold text-strong" data-testid="past-heading">{m.ed_entries_past()}</h2>{/if}
        {#if heading(g)}<h2 class="mb-2 text-base font-semibold text-strong">{heading(g)}</h2>{/if}
        {#if collection.list_style === 'grid'}
          <ul class="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))]">
            {#each g.entries as it (it.uuid)}
              {@const src = coverUrl(it)}
              <li class="overflow-hidden rounded-card border border-line bg-surface" data-entry={it.uuid}>
                <a href={href(it.uuid)} class="block">
                  {#if src}<img {src} alt="" loading="lazy" class="aspect-[4/3] w-full object-cover" />{:else}<span class="flex aspect-[4/3] w-full items-center justify-center bg-surface-muted text-muted"><Newspaper class="size-8" aria-hidden="true" /></span>{/if}
                  <span class="block px-3 pt-2 font-medium text-strong">{it.title}</span>
                </a>
                <div class="flex flex-wrap items-center gap-1 px-3 pt-1 pb-3 text-xs">
                  <input type="checkbox" value={it.uuid} bind:group={selected} aria-label={m.ed_select_item({ title: it.title })} />
                  {@render badges(it)}
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          <div class="relative overflow-x-auto rounded-card border border-line">
            <table class="w-full text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold">
              <caption class="sr-only">{heading(g) || collection.label}</caption>
              <thead><tr><th><span class="sr-only">{m.ed_select()}</span></th><th>{m.ed_f_title()}</th><th>{m.ed_col_date()}</th><th>{m.ed_col_status()}</th></tr></thead>
              <tbody>
                {#each g.entries as it (it.uuid)}
                  <tr data-entry={it.uuid}>
                    <td><input type="checkbox" value={it.uuid} bind:group={selected} aria-label={m.ed_select_item({ title: it.title })} /></td>
                    <td><a class="font-medium text-strong hover:underline" href={href(it.uuid)}>{it.title}</a><br /><span class="text-xs text-muted">{it.path}</span></td>
                    <td class="whitespace-nowrap">{dateText(it)}</td>
                    <td class="whitespace-nowrap">{@render badges(it)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    {/each}
  </div>
  {#if next}<Button variant="outline" class="mt-3" onclick={() => load(true)}>{m.ed_load_more()}</Button>{/if}
{/if}
