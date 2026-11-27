<script lang="ts">
  import { page } from '$app/state';
  import ChevronsLeft from '@lucide/svelte/icons/chevrons-left';
  import ChevronsRight from '@lucide/svelte/icons/chevrons-right';
  import { iconFor } from '#lib/icons.ts';
  import { m, t } from '#lib/i18n.ts';
  import { collectionsForSite, groupedSections, sectionLabel } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { cn } from '#lib/utils.ts';

  /** `drawer` = inside the mobile sheet (always expanded, no collapse button). */
  let { drawer = false, onnavigate }: { drawer?: boolean; onnavigate?: () => void } = $props();
  const collapsed = $derived(!drawer && ui.collapsed);
  // One site chosen: only its collections, so labels need no "(site)" suffix; all sites: every collection.
  const groups = $derived(groupedSections(session.data?.modules, collectionsForSite(session.data?.collections, context.site)));
  const current = $derived(page.url.pathname.replace(/(.)\/+$/, '$1'));
</script>

<nav aria-label={m.app_nav_label()} class="flex min-h-0 flex-1 flex-col">
  <div class="flex-1 overflow-y-auto px-2 py-3">
    {#each groups as g (g.id)}
      <section class="mb-4" aria-labelledby={`nav-${drawer ? 'd-' : ''}${g.id}`}>
        <h2 id={`nav-${drawer ? 'd-' : ''}${g.id}`} class={cn('mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase', collapsed && 'sr-only')}>{t(g.labelKey)}</h2>
        <ul class="flex flex-col gap-0.5">
          {#each g.items as s (s.id)}
            {@const Icon = iconFor(s.icon)}
            {@const active = current === s.route || (s.collection !== undefined && current.startsWith(`${s.route}/`))}
            <li>
              <a
                href={context.href(s.route)}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? sectionLabel(s, t) : undefined}
                data-section={s.id}
                onclick={onnavigate}
                class={cn('flex items-center gap-3 rounded-card px-3 py-2 text-sm font-medium', active ? 'bg-accent text-on-accent' : 'text-fg hover:bg-surface-muted hover:text-strong', collapsed && 'justify-center px-0')}
              >
                <Icon class="size-[18px] shrink-0" aria-hidden="true" />
                <span class={cn(collapsed && 'sr-only')}>{sectionLabel(s, t)}</span>
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
  {#if !drawer}
    <div class="border-t border-line p-2">
      {#if session.data?.version}
        <a
          href={context.href('/settings/admin')}
          onclick={onnavigate}
          class={cn('mb-1 block rounded-card px-3 py-1 text-center font-mono text-xs text-muted hover:bg-surface-muted hover:text-strong', ui.collapsed && 'px-0')}
          title={m.app_version({ version: session.data.version })}
          data-testid="sidebar-version">v{session.data.version}</a
        >
      {/if}
      <button
        type="button"
        class="flex w-full items-center justify-center gap-2 rounded-card px-3 py-2 text-sm text-muted hover:bg-surface-muted hover:text-strong"
        aria-expanded={!ui.collapsed}
        aria-label={ui.collapsed ? m.app_sidebar_expand() : m.app_sidebar_collapse()}
        onclick={() => ui.toggleSidebar()}
      >
        {#if ui.collapsed}<ChevronsRight class="size-4" aria-hidden="true" />{:else}<ChevronsLeft class="size-4" aria-hidden="true" /><span>{m.app_sidebar_collapse()}</span>{/if}
      </button>
    </div>
  {/if}
</nav>
