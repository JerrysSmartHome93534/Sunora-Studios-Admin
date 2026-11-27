<script lang="ts">
  // A collection's list (collection_list blocks now; Phase L's index pages too). Four styles: feed (newest first,
  // dated), curated (drag order), by_year (year headings), grid (picture cards). A collection that uses the event
  // date field splits into Upcoming and Past. `limit` caps the entries shown (upcoming ones first).
  import { eventParts, feedOrder, groupByYear, orderFor, splitsByEvent, type ListEntry, type ListStyle } from '@tpl/core/collections';
  import { placeholderImage, type ThemeCollection, type ThemeContext } from './types.ts';

  let { collection, ctx, limit = 50, style }: { collection: ThemeCollection | undefined; ctx: ThemeContext; limit?: number; style?: ListStyle } = $props();
  const LABELS: Record<string, { upcoming: string; past: string; none: string; undated: string }> = {
    en: { upcoming: 'Upcoming', past: 'Past', none: 'Nothing here yet.', undated: 'Undated' },
    es: { upcoming: 'Próximos', past: 'Anteriores', none: 'Todavía no hay nada.', undated: 'Sin fecha' },
  };
  const text = $derived(LABELS[ctx.locale.slice(0, 2)] ?? LABELS.en!);
  const shown = $derived(style ?? collection?.list_style ?? 'feed');
  const split = $derived(!!collection && splitsByEvent(collection.fields));
  const parts = $derived.by(() => {
    if (!collection) return [];
    if (!split) return [{ key: 'all', heading: '', entries: orderFor(shown, collection.entries).slice(0, limit) }];
    return eventParts(shown, collection.entries, ctx.today || new Date().toISOString().slice(0, 10), limit).map((p) => ({ key: p.key, heading: p.heading ? text[p.heading] : '', entries: p.entries }));
  });
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const dateOf = (e: ListEntry): string => str(e.fields.event_date) || str(e.published_at).slice(0, 10);
  const fmt = (d: string): string => {
    if (!/^\d{4}-\d{2}-\d{2}/.test(d)) return '';
    try {
      return new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(ctx.locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    } catch {
      return d.slice(0, 10);
    }
  };
  const meta = (e: ListEntry): string => [str(e.fields.event_name), str(e.fields.venue), str(e.fields.location), str(e.fields.client)].filter(Boolean).join(' · ');
  const href = (e: ListEntry): string => (ctx.preview ? '#' : e.path);
</script>

{#snippet row(e: ListEntry)}
  <li class="t-entry" data-entry={e.uuid}>
    <a class="t-entry-title" href={href(e)}>{e.title}</a>
    {#if collection?.show_dates && fmt(dateOf(e))}<time class="t-entry-date" datetime={dateOf(e)}>{fmt(dateOf(e))}</time>{/if}
    {#if meta(e)}<span class="t-entry-meta">{meta(e)}</span>{/if}
    {#if e.summary}<p class="t-entry-summary">{e.summary}</p>{/if}
  </li>
{/snippet}

{#snippet list(entries: ListEntry[])}
  {#if shown === 'grid'}
    <ul class="t-entry-grid">
      {#each feedOrder(entries) as e (e.uuid)}
        {@const cover = str(e.fields.cover_image)}
        <li class="t-card" data-entry={e.uuid}>
          <a href={href(e)}>
            <img src={(cover && ctx.mediaUrl(cover, 640)) || placeholderImage(e.title)} alt={cover ? ctx.mediaAlt(cover) : ''} loading="lazy" />
            <span class="t-card-title">{e.title}</span>
          </a>
        </li>
      {/each}
    </ul>
  {:else if shown === 'by_year'}
    {#each groupByYear(entries) as g (g.year ?? 'none')}
      <section class="t-year" data-year={g.year ?? ''}>
        <h3 class="t-year-heading">{g.year ?? text.undated}</h3>
        <ul class="t-entry-list">{#each g.entries as e (e.uuid)}{@render row(e)}{/each}</ul>
      </section>
    {/each}
  {:else}
    <ul class="t-entry-list">{#each entries as e (e.uuid)}{@render row(e)}{/each}</ul>
  {/if}
{/snippet}

{#if collection}
  <div class="t-collection" data-collection={collection.code} data-style={shown}>
    {#if !parts.length}<p class="t-collection-empty">{text.none}</p>{/if}
    {#each parts as p (p.key)}
      <section class="t-collection-part" data-part={p.key}>
        {#if p.heading}<h2 class="t-collection-heading">{p.heading}</h2>{/if}
        {@render list(p.entries)}
      </section>
    {/each}
  </div>
{/if}
