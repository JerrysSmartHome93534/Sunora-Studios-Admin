<script lang="ts">
  import '../app.css';
  import { onMount, type Snippet } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import HelpDrawer from '#lib/components/shell/HelpDrawer.svelte';
  import Header from '#lib/components/shell/Header.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import SessionBanner from '#lib/components/shell/SessionBanner.svelte';
  import ShortcutsDialog from '#lib/components/shell/ShortcutsDialog.svelte';
  import Sidebar from '#lib/components/shell/Sidebar.svelte';
  import Sheet from '#lib/components/ui/Sheet.svelte';
  import Skeleton from '#lib/components/ui/Skeleton.svelte';
  import Toaster from '#lib/components/ui/Toaster.svelte';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { sectionForKey, sectionForPath, sectionLabel } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { theme } from '#lib/stores/theme.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { cn } from '#lib/utils.ts';

  let { children }: { children: Snippet } = $props();

  onMount(() => {
    theme.init();
    ui.init();
    document.documentElement.lang = getLocale();
    void session.load();
    void theme.load();
    void overview.load();
    const timer = setInterval(() => void overview.load(), 60_000);
    return () => clearInterval(timer);
  });

  // The URL owns the chosen site and content language.
  $effect(() => context.syncFromUrl(page.url));

  // After a client-side navigation, move focus to the page so keyboard and screen reader users start at the top.
  afterNavigate((nav) => {
    if (nav.type !== 'enter' && nav.from?.url.pathname !== nav.to?.url.pathname) document.getElementById('main')?.focus({ preventScroll: true });
  });

  const section = $derived(sectionForPath(page.url.pathname, session.data?.collections));
  const title = $derived([section ? sectionLabel(section, t) : m.not_found_title(), session.data?.project_name].filter(Boolean).join(' · '));

  // Keyboard shortcuts: ? opens the list; g then a letter goes to a section.
  let waitingForSecondKey = false;
  let gTimer: ReturnType<typeof setTimeout> | undefined;
  function onkeydown(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (e.key === '?') {
      e.preventDefault();
      ui.shortcuts = !ui.shortcuts;
      return;
    }
    if (waitingForSecondKey) {
      waitingForSecondKey = false;
      clearTimeout(gTimer);
      const target = sectionForKey(e.key.toLowerCase(), session.data?.modules);
      if (target) {
        e.preventDefault();
        void goto(context.href(target.route));
      }
      return;
    }
    if (e.key === 'g') {
      waitingForSecondKey = true;
      gTimer = setTimeout(() => (waitingForSecondKey = false), 1500);
    }
  }
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window {onkeydown} />

<a href="#main" class="sr-only-focusable z-[400] rounded-card bg-accent px-4 py-2 text-on-accent focus:fixed focus:top-2 focus:left-2">{m.app_skip()}</a>
{#if session.ended}<SessionBanner />{/if}

<div class="flex min-h-screen flex-col">
  <Header />
  <div class="flex min-h-0 flex-1">
    <aside class={cn('sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col border-r border-line bg-surface/85 backdrop-blur-md md:flex', ui.collapsed ? 'w-[var(--w-side-collapsed)]' : 'w-[var(--w-side)]')}>
      <Sidebar />
    </aside>
    <main id="main" tabindex="-1" class="min-w-0 flex-1 p-4 outline-none md:p-6">
      <div class="mx-auto max-w-[var(--w-admin)]">
        {#if session.loading && !session.data}
          <Skeleton class="mb-4 h-10 w-64" />
          <Skeleton class="h-40 w-full" />
          <p class="sr-only" role="status">{m.loading()}</p>
        {:else if session.error}
          <LoadError detail={session.error} onretry={() => session.load()} />
        {:else if session.data}
          {@render children()}
        {/if}
      </div>
    </main>
  </div>
</div>

<Sheet bind:open={ui.mobileNav} side="left" title={session.data?.project_name ?? ''}>
  <Sidebar drawer onnavigate={() => (ui.mobileNav = false)} />
  {#if session.data}
    <p class="mt-3 border-t border-line pt-3 text-sm text-muted">{m.app_signed_in_as({ actor: session.data.actor })}<br />{m.app_version({ version: session.data.version })}</p>
  {/if}
</Sheet>
<HelpDrawer />
<ShortcutsDialog />
<Toaster />
