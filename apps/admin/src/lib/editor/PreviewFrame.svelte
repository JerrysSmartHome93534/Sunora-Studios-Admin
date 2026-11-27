<script lang="ts">
  // Live preview: the theme's own components (packages/theme) mounted into a sandboxed srcdoc iframe. The site
  // stylesheet is linked (the admin CSP forbids inline <style>). No scripts run inside the frame: the parent mounts
  // the DOM. `frameDoc()` gives the checks panel the document for axe-core.
  import { mount, unmount, untrack } from 'svelte';
  import { PageLayout, type ThemeContext, type ThemeItem } from '@tpl/theme';
  import siteCss from '@tpl/theme/site.css?url';
  import { m } from '#lib/i18n.ts';

  let { item, ctx, rev, width = $bindable('desktop'), frame = $bindable() }: { item: ThemeItem; ctx: ThemeContext; rev: number; width?: 'desktop' | 'mobile'; frame?: HTMLIFrameElement } = $props();
  let error = $state('');
  let ready = $state(false);
  let app: Record<string, unknown> | undefined;
  const srcdoc = `<!doctype html><html lang="${untrack(() => ctx.locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preview</title><base target="_blank"><link rel="stylesheet" href="${new URL(siteCss, location.href).href}"></head><body></body></html>`;

  let current = $state<{ item: ThemeItem; ctx: ThemeContext }>(untrack(() => ({ item, ctx })));
  $effect(() => {
    void rev;
    current = { item: $state.snapshot(item) as ThemeItem, ctx };
  });

  function draw(): void {
    const target = frame?.contentDocument?.body;
    if (!target) return;
    if (app) void unmount(app);
    try {
      app = mount(PageLayout, {
        target,
        props: {
          get item() {
            return current.item;
          },
          get ctx() {
            return current.ctx;
          },
        },
      });
      error = '';
      ready = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => () => {
    if (app) void unmount(app);
  });
</script>

<div class="flex flex-col gap-2">
  <div class="flex items-center gap-2" role="group" aria-label={m.ed_preview_width()}>
    <button type="button" class="rounded-card border border-line px-2 py-1 text-sm aria-pressed:bg-surface-muted aria-pressed:font-semibold" aria-pressed={width === 'desktop'} onclick={() => (width = 'desktop')}>{m.ed_preview_desktop()}</button>
    <button type="button" class="rounded-card border border-line px-2 py-1 text-sm aria-pressed:bg-surface-muted aria-pressed:font-semibold" aria-pressed={width === 'mobile'} onclick={() => (width = 'mobile')} data-testid="preview-mobile">{m.ed_preview_mobile()}</button>
    {#if ready}<span class="sr-only" role="status">{m.ed_preview_ready()}</span>{/if}
  </div>
  {#if error}<p class="text-sm text-danger-text" role="alert">{m.ed_preview_failed({ detail: error })}</p>{/if}
  <div class="overflow-x-auto rounded-card border border-line bg-surface-muted p-2">
    <iframe bind:this={frame} title={m.ed_preview_title({ title: item.title })} {srcdoc} onload={draw} sandbox="allow-same-origin" class="mx-auto block h-[70vh] rounded-card bg-white" style:width={width === 'mobile' ? '390px' : '100%'} data-testid="preview-frame"></iframe>
  </div>
</div>
