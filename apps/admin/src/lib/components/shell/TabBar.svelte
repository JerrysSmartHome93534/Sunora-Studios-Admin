<script lang="ts">
  import Badge from '#lib/components/ui/Badge.svelte';
  import Sheet from '#lib/components/ui/Sheet.svelte';
  import { iconFor } from '#lib/icons.ts';
  import { m, t } from '#lib/i18n.ts';
  import { areaCount, areaIsAlert } from '#lib/nav-actions.ts';
  import { collectionsForSite, groupedSections, type Area, type GroupId } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import AreaPanel from './AreaPanel.svelte';

  // Phones: four areas get a tab; the rest sit behind More.
  const TAB_AREAS: readonly GroupId[] = ['home', 'content', 'people', 'system'];

  const areas = $derived(groupedSections(session.data?.modules, collectionsForSite(session.data?.collections, context.site)));
  const tabAreas = $derived(areas.filter((a) => TAB_AREAS.includes(a.id)));
  const moreAreas = $derived(areas.filter((a) => !TAB_AREAS.includes(a.id)));
  const sheetArea = $derived(areas.find((a) => a.id === ui.mobileArea));
  const countOf = (areaList: Area[]): number => areaList.reduce((sum, a) => sum + areaCount(a.id, overview.data?.needs_attention, session.data?.modules), 0);
  const alertIn = (areaList: Area[]): boolean => areaList.some((a) => areaIsAlert(a.id, overview.data?.needs_attention, session.data?.modules));
  const closeSheet = (): void => {
    ui.mobileNav = false;
  };
</script>

{#snippet tab(id: GroupId | 'more', label: string, icon: string, areaList: Area[])}
  {@const count = countOf(areaList)}
  {@const Icon = iconFor(icon)}
  <li class="flex-1">
    <button type="button" data-tab={id} aria-haspopup="dialog" onclick={() => ui.openMobile(id)} class="relative flex w-full flex-col items-center gap-0.5 px-1 py-2 text-xs font-medium text-fg">
      <Icon class="size-5" aria-hidden="true" />
      <span class="max-w-full truncate" title={label}>{label}</span>
      {#if count}
        <Badge tone={alertIn(areaList) ? 'danger' : 'neutral'} class="absolute top-0.5 right-[calc(50%-1.75rem)] px-1.5 py-0 text-xs">
          <span aria-hidden="true">{count}</span><span class="sr-only">{m.attn_count({ count })}</span>
        </Badge>
      {/if}
    </button>
  </li>
{/snippet}

<nav aria-label={m.nav_tabs_label()} class="fixed inset-x-0 bottom-0 z-[80] border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
  <ul class="flex">
    {#each tabAreas as area (area.id)}
      {@render tab(area.id, t(area.labelKey), area.icon, [area])}
    {/each}
    {#if moreAreas.length}{@render tab('more', m.nav_more(), 'ellipsis', moreAreas)}{/if}
  </ul>
</nav>

<Sheet bind:open={ui.mobileNav} side="bottom" title={sheetArea ? t(sheetArea.labelKey) : m.nav_more()}>
  {#if sheetArea}
    <AreaPanel area={sheetArea} titled={false} onnavigate={closeSheet} />
  {:else}
    <ul class="flex flex-col gap-0.5">
      {#each moreAreas as area (area.id)}
        {@const Icon = iconFor(area.icon)}
        <li>
          <button type="button" data-area={area.id} onclick={() => ui.openMobile(area.id)} class="flex w-full items-center gap-3 rounded-card px-3 py-2 text-sm font-medium text-fg hover:bg-surface-muted hover:text-strong">
            <Icon class="size-[18px] shrink-0" aria-hidden="true" />{t(area.labelKey)}
          </button>
        </li>
      {/each}
    </ul>
    {#if session.data}
      <p class="mt-3 border-t border-line pt-3 text-sm text-muted">{m.app_signed_in_as({ actor: session.data.actor })}<br />{m.app_version({ version: session.data.version })}</p>
    {/if}
  {/if}
</Sheet>
