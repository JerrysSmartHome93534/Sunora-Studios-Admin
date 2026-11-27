<script lang="ts">
  import Construction from '@lucide/svelte/icons/construction';
  import FileQuestion from '@lucide/svelte/icons/file-question';
  import Empty from '#lib/components/shell/Empty.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import SampleZone from '#lib/components/shell/SampleZone.svelte';
  import { page } from '$app/state';
  import { m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { moduleEnabled, sectionForPath } from '#lib/sections.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import Button from '#lib/components/ui/Button.svelte';

  // Every section in sections.ts has a screen here until its own route replaces it (a +page.svelte next to this folder wins).
  const section = $derived(sectionForPath(page.url.pathname));
  const known = $derived(section && moduleEnabled(session.data?.modules, section.module) ? section : undefined);
</script>

{#if known}
  <PageHead title={t(known.labelKey)} lede={t(known.helpKey)} />
  {#if known.data === 'sample'}
    <SampleZone><Empty icon={Construction} title={m.empty_coming({ section: t(known.labelKey) })} hint={m.empty_hint()} /></SampleZone>
  {:else}
    <Empty icon={Construction} title={m.empty_coming({ section: t(known.labelKey) })} hint={m.empty_hint()} />
  {/if}
{:else}
  <PageHead title={m.not_found_title()} />
  <Empty icon={FileQuestion} title={m.not_found_title()} hint={m.not_found_body()}>
    <Button variant="outline" onclick={() => (location.href = context.href('/'))}>{m.go_overview()}</Button>
  </Empty>
{/if}
