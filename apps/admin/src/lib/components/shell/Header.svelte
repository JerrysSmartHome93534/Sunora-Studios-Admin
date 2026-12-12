<script lang="ts">
  import ViewPanel from './ViewPanel.svelte';
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Languages from '@lucide/svelte/icons/languages';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import { getLocale, m, setInterfaceLocale, type Locale } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { theme } from '#lib/stores/theme.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import Badge from '../ui/Badge.svelte';
  import Button from '../ui/Button.svelte';
  import DropdownMenu from '../ui/DropdownMenu.svelte';
  import Select from '../ui/Select.svelte';
  import Tooltip from '../ui/Tooltip.svelte';
  import NeedsAttention from './NeedsAttention.svelte';

  const s = $derived(session.data);
  const sites = $derived(s?.sites ?? []);
  const siteOptions = $derived([{ value: '', label: m.site_all() }, ...sites.map((x) => ({ value: x.site_code, label: x.site_code }))]);
  const localeOptions = $derived(context.locales.map((l) => ({ value: l, label: l.toUpperCase() })));
  const langItems = $derived([
    { label: m.lang_en(), checked: getLocale() === 'en', onselect: () => setInterfaceLocale('en' as Locale) },
    { label: m.lang_es(), checked: getLocale() === 'es', onselect: () => setInterfaceLocale('es' as Locale) },
  ]);
</script>

<header class="sticky top-0 z-[80] flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface/85 px-3 py-2 backdrop-blur-md">
  <p class="truncate text-base font-bold text-strong" data-testid="project-name" title={s?.project_name ?? ''}>{s?.project_name ?? ''}</p>
  {#if s?.demo}<Badge tone="warn">{m.app_demo()}</Badge>{/if}

  <!-- Phones: name and icons share the first row; the pickers take the second. -->
  {#if sites.length > 1 || localeOptions.length > 1}
    <div class="order-last flex w-full gap-2 md:order-none md:w-auto">
      {#if sites.length > 1}
        <Select label={m.site_label()} options={siteOptions} value={context.site} onchange={(v) => context.setSite(v)} class="max-md:flex-1" />
      {/if}
      {#if localeOptions.length > 1}
        <Select label={m.locale_label()} options={localeOptions} value={context.locale || localeOptions[0]?.value || ''} onchange={(v) => context.setLocale(v)} class="min-w-20" />
      {/if}
    </div>
  {/if}

  <div class="ml-auto flex items-center gap-1">
    {#if s}
      <p class="mr-2 hidden text-sm text-muted lg:block" data-testid="who">{m.app_signed_in_as({ actor: s.actor })} · {m.app_version({ version: s.version })}</p>
    {/if}
    <NeedsAttention />
    <Tooltip text={m.help_open()}>
      {#snippet trigger(props)}<Button {...props} variant="ghost" size="icon" data-testid="help-open" onclick={() => (ui.help = true)}><CircleHelp class="size-5" aria-hidden="true" /></Button>{/snippet}
    </Tooltip>
    <Tooltip text={m.shortcuts_open()}>
      {#snippet trigger(props)}<Button {...props} variant="ghost" size="icon" class="max-sm:hidden" data-testid="shortcuts-open" onclick={() => (ui.shortcuts = true)}><Keyboard class="size-5" aria-hidden="true" /></Button>{/snippet}
    </Tooltip>
    <DropdownMenu items={langItems} label={m.lang_label()}>
      {#snippet trigger(props)}<Button {...props} variant="ghost" size="icon" data-testid="lang-menu"><Languages class="size-5" aria-hidden="true" /></Button>{/snippet}
    </DropdownMenu>
    <ViewPanel />
    <Tooltip text={theme.effective === 'dark' ? m.theme_to_light() : m.theme_to_dark()}>
      {#snippet trigger(props)}
        <Button {...props} variant="ghost" size="icon" data-testid="theme-toggle" onclick={() => theme.toggle()}>
          {#if theme.effective === 'dark'}<Sun class="size-5" aria-hidden="true" />{:else}<Moon class="size-5" aria-hidden="true" />{/if}
        </Button>
      {/snippet}
    </Tooltip>
  </div>
</header>
