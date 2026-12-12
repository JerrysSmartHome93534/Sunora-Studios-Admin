<script lang="ts">
  import { page } from '$app/state';
  import Badge from '#lib/components/ui/Badge.svelte';
  import { iconFor } from '#lib/icons.ts';
  import { m, t } from '#lib/i18n.ts';
  import { areaCount, areaIsAlert } from '#lib/nav-actions.ts';
  import { collectionsForSite, groupedSections, sectionForPath } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { cn } from '#lib/utils.ts';
  import AreaPanel from './AreaPanel.svelte';

  // One site chosen: only its collections, so labels need no "(site)" suffix; all sites: every collection.
  const areas = $derived(groupedSections(session.data?.modules, collectionsForSite(session.data?.collections, context.site)));
  const routeAreaId = $derived(sectionForPath(page.url.pathname, session.data?.collections)?.group);
  const activeArea = $derived(areas.find((a) => a.id === (ui.pickedArea ?? routeAreaId)) ?? areas[0]);
</script>

<nav aria-label={m.app_nav_label()} class="flex min-h-0 flex-1">
  <div class="flex w-[var(--w-rail)] shrink-0 flex-col border-r border-line">
    <ul class="flex flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-3">
      {#each areas as area (area.id)}
        {@const Icon = iconFor(area.icon)}
        {@const isActive = area.id === activeArea?.id}
        {@const count = areaCount(area.id, overview.data?.needs_attention, session.data?.modules)}
        <li>
          <button
            type="button"
            data-area={area.id}
            aria-controls="area-panel"
            aria-expanded={isActive ? ui.panelOpen : undefined}
            aria-label={isActive ? `${t(area.labelKey)}: ${ui.panelOpen ? m.nav_panel_hide() : m.nav_panel_show()}` : undefined}
            title={isActive ? (ui.panelOpen ? m.nav_panel_hide() : m.nav_panel_show()) : undefined}
            onclick={() => ui.chooseArea(area.id, activeArea?.id)}
            class={cn('relative flex w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-xs leading-tight font-medium', isActive ? 'bg-accent text-on-accent' : 'text-fg hover:bg-surface-muted hover:text-strong')}
          >
            <Icon class="size-5 shrink-0" aria-hidden="true" />
            <span class="max-w-full truncate" title={t(area.labelKey)}>{t(area.labelKey)}</span>
            {#if count}
              <Badge tone={areaIsAlert(area.id, overview.data?.needs_attention, session.data?.modules) ? 'danger' : 'neutral'} class="absolute top-0.5 right-0.5 px-1.5 py-0 text-xs">
                <span aria-hidden="true">{count}</span><span class="sr-only">{m.attn_count({ count })}</span>
              </Badge>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
    {#if session.data?.version}
      <a
        href={context.href('/settings/admin')}
        class="m-1.5 block truncate rounded-card px-1 py-1 text-center font-mono text-xs text-muted hover:bg-surface-muted hover:text-strong"
        title={m.app_version({ version: session.data.version })}
        data-testid="sidebar-version">v{session.data.version}</a
      >
    {/if}
  </div>
  <div id="area-panel" class={cn('w-[var(--w-panel)] min-w-0 overflow-y-auto', !ui.panelOpen && 'hidden')}>
    {#if ui.panelOpen && activeArea}<AreaPanel area={activeArea} />{/if}
  </div>
</nav>
