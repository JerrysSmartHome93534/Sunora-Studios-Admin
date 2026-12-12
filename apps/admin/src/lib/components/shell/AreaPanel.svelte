<script lang="ts">
  import { page } from '$app/state';
  import { iconFor } from '#lib/icons.ts';
  import { m, t } from '#lib/i18n.ts';
  import { createFor, needsYouFor } from '#lib/nav-actions.ts';
  import { sectionLabel, type Area } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { cn } from '#lib/utils.ts';

  /** One area's panel: Needs you, Create, Screens. `titled` = false inside a sheet, which shows the title itself. */
  let { area, titled = true, onnavigate }: { area: Area; titled?: boolean; onnavigate?: () => void } = $props();
  const uid = $props.id();
  const attention = $derived(overview.data?.needs_attention);
  const needsYou = $derived(needsYouFor(area.id, session.data?.modules));
  const pending = $derived(attention ? needsYou.filter((x) => attention[x.count] > 0) : []);
  const creates = $derived(createFor(area.id, session.data?.modules));
  const current = $derived(page.url.pathname.replace(/(.)\/+$/, '$1'));
</script>

<div class="flex flex-col gap-5 px-2 py-3">
  {#if titled}<h2 class="px-3 text-base font-semibold text-strong">{t(area.labelKey)}</h2>{/if}

  {#if needsYou.length}
    <section aria-labelledby={`${uid}-needs`}>
      <h3 id={`${uid}-needs`} class="mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase">{m.nav_needs_you()}</h3>
      {#if pending.length}
        <ul class="flex flex-col gap-0.5">
          {#each pending as x (x.count)}
            <li>
              <a href={context.href(x.href)} onclick={onnavigate} class={cn('block rounded-card px-3 py-2 text-sm font-medium hover:bg-surface-muted hover:text-strong', x.failure ? 'text-danger-text' : 'text-fg')}>{t(x.labelKey, { count: attention?.[x.count] ?? 0 })}</a>
            </li>
          {/each}
        </ul>
      {:else if attention}
        <p class="px-3 text-sm text-muted">{m.nav_all_clear()}</p>
      {/if}
    </section>
  {/if}

  {#if creates.length}
    <section aria-labelledby={`${uid}-create`}>
      <h3 id={`${uid}-create`} class="mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase">{m.nav_create()}</h3>
      <div class="flex flex-wrap gap-1.5 px-3">
        {#each creates as x (x.href)}
          <a href={context.href(x.href)} onclick={onnavigate} class="inline-flex h-8 items-center rounded-card border border-line px-3 text-sm font-medium text-fg hover:bg-surface-muted hover:text-strong">{t(x.labelKey)}</a>
        {/each}
      </div>
    </section>
  {/if}

  <section aria-labelledby={`${uid}-screens`}>
    <h3 id={`${uid}-screens`} class="mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase">{m.nav_screens()}</h3>
    <ul class="flex flex-col gap-0.5">
      {#each area.items as s (s.id)}
        {@const Icon = iconFor(s.icon)}
        {@const active = current === s.route || (s.collection !== undefined && current.startsWith(`${s.route}/`))}
        <li>
          <a
            href={context.href(s.route)}
            aria-current={active ? 'page' : undefined}
            data-section={s.id}
            onclick={onnavigate}
            class={cn('flex items-center gap-3 rounded-card px-3 py-2 text-sm font-medium', active ? 'bg-accent text-on-accent' : 'text-fg hover:bg-surface-muted hover:text-strong')}
          >
            <Icon class="size-[18px] shrink-0" aria-hidden="true" />
            <span>{sectionLabel(s, t)}</span>
          </a>
        </li>
      {/each}
    </ul>
  </section>
</div>
