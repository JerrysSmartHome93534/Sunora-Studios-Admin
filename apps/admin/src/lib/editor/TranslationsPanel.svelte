<script lang="ts">
  // Per-locale status of this item's translation group (missing / draft / published / outdated) and
  // "Create translation", which copies the default-locale item into a new draft in that locale.
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { contentApi } from './content-api.ts';
  import { errorText } from './errors.ts';
  import type { TranslationRow } from './types.ts';

  let { uuid, site }: { uuid: string; site: string } = $props();
  let rows = $state<TranslationRow[]>([]);
  let error = $state('');
  let busy = $state(false);
  const tone = { missing: 'neutral', draft: 'warn', published: 'ok', outdated: 'danger' } as const;

  async function load(): Promise<void> {
    try {
      rows = await contentApi.translations(uuid);
    } catch (e) {
      error = errorText(e);
    }
  }
  $effect(() => {
    void uuid;
    void load();
  });
  function open(target: string, locale: string): void {
    const u = new URL(page.url.href);
    u.searchParams.set('item', target);
    u.searchParams.set('locale', locale);
    u.searchParams.set('site', site);
    void goto(u);
  }
  async function create(locale: string): Promise<void> {
    busy = true;
    try {
      const r = await contentApi.translate(uuid, locale);
      if (r.parent_missing) toasts.push(m.ed_tr_parent_missing(), 'info');
      toasts.push(m.ed_tr_created({ locale: locale.toUpperCase() }), 'success');
      open(r.item.uuid, locale);
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-3" data-testid="translations-panel">
  <p class="text-sm text-muted">{m.ed_tr_intro()}</p>
  {#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
  <ul class="flex flex-col gap-2">
    {#each rows as r (r.locale)}
      <li class="flex flex-wrap items-center gap-2 rounded-card border border-line p-2 text-sm" data-locale={r.locale}>
        <span class="w-10 font-semibold text-strong uppercase">{r.locale}</span>
        <Badge tone={tone[r.status]}>{t(`ed_tr_${r.status}`)}</Badge>
        {#if r.is_default}<span class="text-xs text-muted">{m.ed_tr_default()}</span>{/if}
        <span class="min-w-0 flex-1 truncate" title={r.title ?? ''}>{r.title ?? ''}</span>
        {#if r.uuid && r.uuid !== uuid}<Button variant="outline" size="sm" onclick={() => open(r.uuid!, r.locale)}>{m.ed_open()}<span class="sr-only"> {r.locale}</span></Button>{/if}
        {#if r.status === 'missing'}<Button size="sm" disabled={busy} onclick={() => create(r.locale)} data-testid="create-translation-{r.locale}">{m.ed_tr_create()}<span class="sr-only"> {r.locale}</span></Button>{/if}
      </li>
    {/each}
  </ul>
</div>
