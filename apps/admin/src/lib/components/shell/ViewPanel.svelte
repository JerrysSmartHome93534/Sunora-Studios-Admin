<script lang="ts">
  // View: the person's own admin look. Controls on the left, a live preview on the right (stacked on phones).
  // Changes are staged: the preview follows every click, the console changes only on Apply. Reset goes back to what is
  // applied; Defaults stages the template look. Closing without Apply discards the staged choice.
  import { Popover } from 'bits-ui';
  import Palette from '@lucide/svelte/icons/palette';
  import { BACKGROUNDS, DEFAULT_PREFS, MODES, PALETTES, TEXT_SIZES, resolveMode, type Prefs, type Resolved } from '@tpl/core/appearance';
  import Button from '#lib/components/ui/Button.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Switch from '#lib/components/ui/Switch.svelte';
  import AppearancePreview from './AppearancePreview.svelte';
  import { m } from '#lib/i18n.ts';
  import { theme } from '#lib/stores/theme.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { cn } from '#lib/utils.ts';

  let open = $state(false);
  let staged = $state<Prefs>({ ...DEFAULT_PREFS });
  let size = $state(100);
  let previewOverride = $state<Resolved | null>(null);
  let saving = $state(false);

  const systemDark = (): boolean => {
    try {
      return matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  };
  const resolved = $derived(resolveMode(staged, new Date().getHours(), systemDark()));
  const previewMode = $derived(previewOverride ?? resolved);
  const dirty = $derived(JSON.stringify(staged) !== JSON.stringify(theme.prefs) || size !== theme.textSize);

  function stage(): void {
    staged = { ...theme.prefs };
    size = theme.textSize;
    previewOverride = null;
  }
  async function apply(): Promise<void> {
    saving = true;
    const ok = await theme.save({ ...staged }, size);
    saving = false;
    toasts.push(ok ? m.view_saved() : m.view_save_failed(), ok ? 'success' : 'error');
  }

  const modeLabel: Record<(typeof MODES)[number], () => string> = { system: m.view_mode_system, light: m.view_mode_light, dark: m.view_mode_dark, schedule: m.view_mode_schedule };
  const bgLabel: Record<(typeof BACKGROUNDS)[number], () => string> = { glow: m.view_bg_glow, soft: m.view_bg_soft, plain: m.view_bg_plain };
  const accentLabel: Record<string, () => string> = { violet: m.view_accent_violet, blue: m.view_accent_blue, teal: m.view_accent_teal, sage: m.view_accent_sage, rust: m.view_accent_rust, rose: m.view_accent_rose };
  const hours = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }) }));
  const seg = (on: boolean) => cn('h-8 flex-1 rounded-card px-2 text-sm font-medium transition-colors', on ? 'bg-accent text-on-accent' : 'text-fg hover:bg-surface-muted');
</script>

<Popover.Root bind:open onOpenChange={(o) => o && stage()}>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button {...props} variant="ghost" size="icon" aria-label={m.view_title()} title={m.view_title()} data-testid="view-trigger"><Palette class="size-5" aria-hidden="true" /></Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Portal>
    <Popover.Content
      align="end"
      sideOffset={6}
      collisionPadding={8}
      class="z-[150] max-h-[calc(100vh-5rem)] w-[min(44rem,calc(100vw-1rem))] overflow-y-auto rounded-card border border-line bg-surface p-4 shadow-[var(--shadow-lift)]"
      data-testid="view-panel"
    >
      <h2 class="mb-3 text-base font-semibold text-strong">{m.view_title()}</h2>
      <div class="grid gap-5 md:grid-cols-[1fr_19rem]">
        <div class="space-y-4">
          <fieldset>
            <legend class="mb-1.5 text-sm font-medium text-strong">{m.view_mode()}</legend>
            <div class="flex gap-1 rounded-card border border-line p-1" role="radiogroup" aria-label={m.view_mode()}>
              {#each MODES as mode (mode)}
                <button type="button" role="radio" aria-checked={staged.mode === mode} class={seg(staged.mode === mode)} data-testid="view-mode-{mode}" onclick={() => ((staged.mode = mode), (previewOverride = null))}>{modeLabel[mode]()}</button>
              {/each}
            </div>
            {#if staged.mode === 'schedule'}
              <div class="mt-2 grid grid-cols-2 gap-2 text-sm">
                <label class="space-y-1"><span class="text-muted">{m.view_light_from()}</span>
                  <Select label={m.view_light_from()} options={hours} value={String(staged.light_hour)} onchange={(v) => (staged.light_hour = Number(v))} /></label>
                <label class="space-y-1"><span class="text-muted">{m.view_dark_from()}</span>
                  <Select label={m.view_dark_from()} options={hours} value={String(staged.dark_hour)} onchange={(v) => (staged.dark_hour = Number(v))} /></label>
              </div>
            {/if}
          </fieldset>

          <fieldset>
            <legend class="mb-1.5 text-sm font-medium text-strong">{m.view_accent()}</legend>
            <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={m.view_accent()}>
              {#each PALETTES as p (p.code)}
                {@const c = p[previewMode]}
                <button
                  type="button"
                  role="radio"
                  aria-checked={staged.accent === p.code}
                  aria-label={accentLabel[p.code]?.() ?? p.code}
                  title={accentLabel[p.code]?.() ?? p.code}
                  data-testid="view-accent-{p.code}"
                  class={cn('size-9 rounded-full border-2 transition-transform hover:scale-105', staged.accent === p.code ? 'border-strong ring-2 ring-ring ring-offset-2 ring-offset-surface' : 'border-line')}
                  style="background:radial-gradient(circle at 30% 30%, rgb({c.glow[0].join(',')}), {c.accent} 70%)"
                  onclick={() => (staged.accent = p.code)}
                ></button>
              {/each}
            </div>
          </fieldset>

          <fieldset>
            <legend class="mb-1.5 text-sm font-medium text-strong">{m.view_background()}</legend>
            <div class="flex gap-1 rounded-card border border-line p-1" role="radiogroup" aria-label={m.view_background()}>
              {#each BACKGROUNDS as b (b)}
                <button type="button" role="radio" aria-checked={staged.background === b} class={seg(staged.background === b)} data-testid="view-bg-{b}" onclick={() => (staged.background = b)}>{bgLabel[b]()}</button>
              {/each}
            </div>
          </fieldset>

          <div class="flex items-center justify-between gap-3">
            <span class="text-sm"><span class="font-medium text-strong">{m.view_high_contrast()}</span><br /><span class="text-muted">{m.view_high_contrast_hint()}</span></span>
            <Switch bind:checked={staged.high_contrast} label={m.view_high_contrast()} />
          </div>

          <fieldset>
            <legend class="mb-1.5 text-sm font-medium text-strong">{m.view_text_size()}</legend>
            <div class="flex gap-1 rounded-card border border-line p-1" role="radiogroup" aria-label={m.view_text_size()}>
              {#each TEXT_SIZES as s (s)}
                <button type="button" role="radio" aria-checked={size === s} class={seg(size === s)} data-testid="view-size-{s}" onclick={() => (size = s)}>{s}%</button>
              {/each}
            </div>
            <p class="mt-1 text-xs text-muted">{m.view_text_size_hint()}</p>
          </fieldset>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between text-sm">
            <span class="font-medium text-strong">{m.view_preview()}</span>
            <div class="flex gap-1" role="radiogroup" aria-label={m.view_preview()}>
              {#each ['light', 'dark'] as const as pm (pm)}
                <button type="button" role="radio" aria-checked={previewMode === pm} class={cn('rounded-card px-2 py-0.5 text-xs', previewMode === pm ? 'bg-surface-muted font-semibold text-strong' : 'text-muted hover:text-strong')} onclick={() => (previewOverride = pm)}>{pm === 'light' ? m.view_mode_light() : m.view_mode_dark()}</button>
              {/each}
            </div>
          </div>
          <AppearancePreview prefs={staged} mode={previewMode} textSize={size} />
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Button variant="ghost" size="sm" onclick={() => ((staged = { ...DEFAULT_PREFS }), (size = 100))} data-testid="view-defaults">{m.view_defaults()}</Button>
        <span class="ml-auto"></span>
        <Button variant="outline" size="sm" disabled={!dirty} onclick={stage} data-testid="view-reset">{m.view_reset()}</Button>
        <Button size="sm" disabled={!dirty || saving} onclick={apply} data-testid="view-apply">{m.view_apply()}</Button>
      </div>
    </Popover.Content>
  </Popover.Portal>
</Popover.Root>
