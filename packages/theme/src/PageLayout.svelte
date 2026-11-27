<script lang="ts">
  // One page: site header (name, menu, language switcher, search), the item's title, lead (intro or summary), cover
  // picture, body blocks, optional extra content, footer. Works for every kind; an entry's collection fields (venue,
  // event date, client...) show as a short facts list. Menus, search and the language switcher come from the context.
  import type { Snippet } from 'svelte';
  import Blocks from './Blocks.svelte';
  import Image from './blocks/Image.svelte';
  import type { MenuLink, ThemeContext, ThemeItem } from './types.ts';

  let { item, ctx, children }: { item: ThemeItem; ctx: ThemeContext; children?: Snippet } = $props();
  const coverOf = (v: unknown): string => (typeof v === 'string' ? v : '');
  const cover = $derived(coverOf(item.fields.cover_media) || coverOf(item.fields.cover_image));
  const lead = $derived(typeof item.fields.intro === 'string' && item.fields.intro && !item.fields.intro.includes('<') ? item.fields.intro : item.summary);
  const FACTS = ['client', 'role', 'year', 'venue', 'event_name', 'event_date', 'event_end', 'location', 'doi'] as const;
  const facts = $derived(FACTS.map((k) => [k, item.fields[k]] as const).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const label = (k: string) => (k === 'doi' ? 'DOI' : (k[0]!.toUpperCase() + k.slice(1)).replace('_', ' '));
  const T: Record<string, { menu: string; search: string; go: string; language: string }> = {
    en: { menu: 'Main menu', search: 'Search', go: 'Search', language: 'Language' },
    es: { menu: 'Menú principal', search: 'Buscar', go: 'Buscar', language: 'Idioma' },
  };
  const t = $derived(T[ctx.locale.slice(0, 2)] ?? T.en!);
  const target = (l: MenuLink) => (l.new_tab ? { target: '_blank', rel: 'noopener noreferrer' } : {});
</script>

{#snippet links(list: MenuLink[])}
  <ul>
    {#each list as l (l.href + l.label)}
      <li>
        <a href={l.href} {...target(l)}>{l.label}</a>
        {#if l.children?.length}<ul>{#each l.children as c (c.href + c.label)}<li><a href={c.href} {...target(c)}>{c.label}</a></li>{/each}</ul>{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="t-page" data-kind={item.kind} lang={ctx.locale}>
  {#if ctx.banner}<p class="t-banner">{ctx.banner}</p>{/if}
  <header class="t-site-header">
    <a class="t-site-name" href={ctx.homeHref ?? '/'}>{ctx.siteName}</a>
    {#if ctx.menus?.header.length}<nav class="t-nav" aria-label={t.menu}>{@render links(ctx.menus.header)}</nav>{/if}
    {#if ctx.alternates?.length}
      <nav class="t-lang" aria-label={t.language}>{#each ctx.alternates as a (a.locale)}<a href={a.href} hreflang={a.locale} lang={a.locale}>{a.locale.toUpperCase()}</a>{/each}</nav>
    {/if}
    {#if ctx.searchAction}
      <form class="t-search" method="get" action={ctx.searchAction} role="search"><input type="search" name="q" maxlength="100" aria-label={t.search} placeholder={t.search} /><button type="submit" class="t-button" data-style="secondary">{t.go}</button></form>
    {/if}
  </header>
  <main class="t-main">
    <article>
      <h1 class="t-title">{item.title}</h1>
      {#if typeof item.fields.tagline === 'string' && item.fields.tagline}<p class="t-tagline">{item.fields.tagline}</p>{/if}
      {#if lead}<p class="t-lead">{lead}</p>{/if}
      {#if facts.length}
        <dl class="t-facts">{#each facts as [k, v] (k)}<dt>{label(k)}</dt><dd>{String(v)}</dd>{/each}</dl>
      {/if}
      {#if cover}<Image media_uuid={cover} {ctx} />{/if}
      <Blocks blocks={item.blocks} {ctx} />
      {@render children?.()}
    </article>
  </main>
  <footer class="t-site-footer">
    {#if ctx.menus?.footer.length}<nav class="t-nav t-footer-nav" aria-label={t.menu}>{@render links(ctx.menus.footer)}</nav>{/if}
    {#if ctx.social?.length}<ul class="t-social">{#each ctx.social as s (s.url)}<li><a href={s.url} rel="me noopener noreferrer">{s.network}</a></li>{/each}</ul>{/if}
    <p>© {ctx.siteName}{#if ctx.version}{' '}<span class="t-version">· v{ctx.version}</span>{/if}</p>
  </footer>
</div>
