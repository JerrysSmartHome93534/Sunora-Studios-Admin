<script lang="ts">
  import '@tpl/theme/site.css';
  import type { Snippet } from 'svelte';
  import type { LayoutData } from './$types';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();
  const head = $derived(data.view.head);
  const chrome = $derived(data.view.chrome);
</script>

<svelte:head>
  <title>{head.title}</title>
  {#if head.description}<meta name="description" content={head.description} />{/if}
  <link rel="canonical" href={head.canonical} />
  {#if head.robots}<meta name="robots" content={head.robots} />{/if}
  {#each Object.entries(head.og) as [k, v] (k)}<meta property={k} content={v} />{/each}
  {#each Object.entries(head.twitter) as [k, v] (k)}<meta name={k} content={v} />{/each}
  {#each head.hreflang as h (h.hreflang)}<link rel="alternate" hreflang={h.hreflang} href={h.href} />{/each}
  {#each head.feeds as f (f.href)}<link rel="alternate" type={f.type} title={f.title} href={f.href} />{/each}
  {#if head.jsonld}{@html `<script type="application/ld+json">${head.jsonld}</script>`}{/if}
  {#each chrome.headScripts as src (src)}<script {src} defer></script>{/each}
  {#if chrome.turnstileSiteKey}<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>{/if}
  {#if chrome.rumTag}<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon={JSON.stringify({ token: chrome.rumTag })}></script>{/if}
</svelte:head>

{@render children()}

{#each chrome.footScripts as src (src)}<script {src} defer></script>{/each}
