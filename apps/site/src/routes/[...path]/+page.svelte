<script lang="ts">
  import { PageLayout, type ThemeContext } from '@tpl/theme';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const v = $derived(data.view);
  const ctx: ThemeContext = $derived({
    locale: v.locale,
    siteName: v.siteName,
    mediaUrl: (uuid, width) => v.media[uuid]?.urls[width] ?? null,
    mediaAlt: (uuid) => v.media[uuid]?.alt ?? '',
    snippets: v.snippets,
    forms: v.forms,
    collections: v.collections,
    today: v.today,
    embeds: 'iframe',
    preview: false,
    menus: v.chrome.menus,
    social: v.chrome.social,
    alternates: v.chrome.alternates,
    homeHref: v.chrome.homeHref,
    searchAction: v.chrome.searchAction,
    formAction: (uuid) => `/api/forms/${uuid}`,
    turnstileSiteKey: v.chrome.turnstileSiteKey,
    formResult: v.chrome.formResult,
    banner: v.chrome.banner,
    version: v.chrome.version,
  });
  const es = $derived(v.locale.startsWith('es'));
</script>

<PageLayout item={v.item} {ctx}>
  {#if v.list}
    {#if v.list.pages > 1}
      <nav class="t-pager" aria-label={es ? 'Páginas' : 'Pages'}>
        {#if v.list.prevHref}<a rel="prev" href={v.list.prevHref}>{es ? 'Más recientes' : 'Newer'}</a>{:else}<span></span>{/if}
        <span>{v.list.page} / {v.list.pages}</span>
        {#if v.list.nextHref}<a rel="next" href={v.list.nextHref}>{es ? 'Más antiguos' : 'Older'}</a>{:else}<span></span>{/if}
      </nav>
    {/if}
    {#if v.list.feeds.length}
      <p class="t-feeds">{es ? 'Suscribirse' : 'Subscribe'}: {#each v.list.feeds as f, i (f.href)}{#if i}, {/if}<a href={f.href}>{f.href.split('/').pop()}</a>{/each}</p>
    {/if}
  {/if}
  {#if v.search?.searched}
    <p>{v.search.hits.length} {es ? 'resultados para' : 'results for'} “{v.search.q}”</p>
    <ul class="t-results">
      {#each v.search.hits as h (h.uuid)}
        <li><a href={h.path}>{h.title}</a>{#if h.excerpt}<p>{@html h.excerpt}</p>{/if}</li>
      {/each}
    </ul>
  {/if}
</PageLayout>
