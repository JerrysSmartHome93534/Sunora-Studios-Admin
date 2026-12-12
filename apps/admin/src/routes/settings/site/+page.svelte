<script lang="ts">
  import { untrack } from 'svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Trash from '@lucide/svelte/icons/trash';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import MediaPicker from '#lib/structure/MediaPicker.svelte';
  import { addOrigin, scriptAllowed } from '#lib/structure/origins.ts';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import { isHttpsUrl } from '#lib/structure/slug.ts';
  import type { SettingValue } from '#lib/structure/types.ts';

  interface Social {
    network: string;
    url: string;
  }
  interface Form {
    site_name: string;
    seo_title_pattern: string;
    seo_description: string;
    share_media_uuid: string | null;
    social_links: Social[];
    code_injection_script_origins: string[];
    header_scripts: string[];
    footer_scripts: string[];
  }
  const CODES = ['site_name', 'seo_title_pattern', 'seo_description', 'share_media_uuid', 'social_links', 'code_injection_script_origins', 'header_scripts', 'footer_scripts'] as const;
  const blank = (): Form => ({ site_name: '', seo_title_pattern: '%s', seo_description: '', share_media_uuid: null, social_links: [], code_injection_script_origins: [], header_scripts: [], footer_scripts: [] });

  let form = $state<Form>(blank());
  let saved = $state<Form>(blank());
  let versions = $state<Record<string, number>>({});
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await api.get<{ settings: Record<string, SettingValue> }>('/api/site-settings', { site: scope.site });
      const f = blank();
      const v: Record<string, number> = {};
      for (const c of CODES) {
        const s = r.settings[c];
        if (s) {
          (f as unknown as Record<string, unknown>)[c] = s.value ?? (f as unknown as Record<string, unknown>)[c];
          v[c] = s.row_version;
        }
      }
      form = structuredClone(f);
      saved = structuredClone(f);
      versions = v;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  let key = $state('');
  $effect(() => {
    const k = scope.site;
    untrack(() => {
      if (scope.ready && k !== key) {
        key = k;
        void load();
      }
    });
  });

  const snap = (): Form => $state.snapshot(form) as Form;
  const changed = $derived(CODES.filter((c) => JSON.stringify(form[c]) !== JSON.stringify(saved[c])));
  const patternBad = $derived(!form.seo_title_pattern.includes('%s'));
  const socialBad = $derived(form.social_links.some((s) => !s.network.trim() || !isHttpsUrl(s.url)));
  const strayScripts = $derived([...form.header_scripts, ...form.footer_scripts].filter((u) => !scriptAllowed(u, form.code_injection_script_origins)));
  const canSave = $derived(changed.length > 0 && !patternBad && !socialBad && !strayScripts.length && !busy);

  // --- origins and scripts
  let originInput = $state('');
  let originError = $state<string | null>(null);
  function tryAddOrigin(): void {
    const r = addOrigin(form.code_injection_script_origins, originInput);
    if (!r.ok) {
      originError = t(`sx_origin_${r.problem}`);
      return;
    }
    originError = null;
    form.code_injection_script_origins = r.list;
    originInput = '';
  }
  let scriptInput = $state<{ header: string; footer: string }>({ header: '', footer: '' });
  let scriptError = $state<{ header: string | null; footer: string | null }>({ header: null, footer: null });
  function tryAddScript(where: 'header' | 'footer'): void {
    const u = scriptInput[where].trim();
    const list = form[`${where}_scripts`];
    if (!/^https:\/\//.test(u)) scriptError[where] = m.sx_script_not_https();
    else if (!scriptAllowed(u, form.code_injection_script_origins)) scriptError[where] = m.sx_script_origin_missing();
    else if (list.includes(u)) scriptError[where] = m.sx_origin_duplicate();
    else {
      scriptError[where] = null;
      form[`${where}_scripts`] = [...list, u];
      scriptInput[where] = '';
    }
  }

  async function save(): Promise<void> {
    busy = true;
    const now = snap();
    try {
      await api.patch('/api/site-settings', { site: scope.site, updates: changed.map((c) => ({ code: c, value: now[c], row_version: versions[c] ?? 1 })) });
      toasts.push(m.sx_settings_saved(), 'success');
      await load();
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }
</script>

<PageHead title={t('sec_site_settings')} lede={t('help_site_settings')} />
<HelpNote id="settings">
  <p>{m.sx_settings_help_1()}</p>
  <p>{m.sx_settings_help_2()}</p>
</HelpNote>
<ScopeNote language={false} />

{#if error}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading}
  <div class="h-64 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else}
  <form
    class="flex max-w-3xl flex-col gap-4"
    onsubmit={(e) => {
      e.preventDefault();
      if (canSave) void save();
    }}
    data-testid="settings-form"
  >
    <Card class="flex flex-col gap-3">
      <h2 class="text-base font-semibold text-strong">{m.sx_settings_general()}</h2>
      <Field label={m.sx_settings_name()} id="s-name" help={m.sx_settings_name_help()}><Input id="s-name" bind:value={form.site_name} maxlength={200} data-testid="s-name" /></Field>
      <Field label={m.sx_settings_pattern()} id="s-pattern" help={m.sx_settings_pattern_help()} error={patternBad ? m.sx_settings_pattern_bad() : null}>
        <Input id="s-pattern" bind:value={form.seo_title_pattern} maxlength={100} aria-invalid={patternBad ? 'true' : undefined} data-testid="s-pattern" />
      </Field>
      <Field label={m.sx_settings_desc()} id="s-desc" help={m.sx_settings_desc_help()}><Textarea id="s-desc" bind:value={form.seo_description} maxlength={1000} /></Field>
      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium text-strong">{m.sx_settings_share()}</span>
        <MediaPicker value={form.share_media_uuid} onchange={(u) => (form.share_media_uuid = u)} label={m.sx_settings_share()} />
        <p class="text-xs text-muted">{m.sx_settings_share_help()}</p>
      </div>
    </Card>

    <Card class="flex flex-col gap-3">
      <h2 class="text-base font-semibold text-strong">{m.sx_settings_social()}</h2>
      {#each form.social_links as s, i (i)}
        <div class="flex gap-2">
          <Input bind:value={s.network} placeholder={m.sx_settings_network()} aria-label={m.sx_settings_network()} class="w-36" maxlength={40} />
          <Input bind:value={s.url} placeholder="https://" aria-label={m.sx_settings_social_url()} aria-invalid={s.url && !isHttpsUrl(s.url) ? 'true' : undefined} />
          <Button variant="ghost" size="icon" aria-label={m.sx_remove()} onclick={() => (form.social_links = form.social_links.filter((_, j) => j !== i))}><Trash class="size-4" aria-hidden="true" /></Button>
        </div>
      {/each}
      {#if socialBad}<p role="alert" class="text-xs text-danger-text">{m.sx_settings_social_bad()}</p>{/if}
      <div><Button variant="outline" size="sm" onclick={() => (form.social_links = [...form.social_links, { network: '', url: '' }])}><Plus class="size-4" aria-hidden="true" />{m.sx_settings_social_add()}</Button></div>
    </Card>

    <Card class="flex flex-col gap-3" data-testid="injection">
      <h2 class="flex items-center gap-2 text-base font-semibold text-strong"><ShieldCheck class="size-5" aria-hidden="true" />{m.sx_settings_injection()}</h2>
      <p class="text-sm text-muted" data-testid="injection-why">{m.sx_settings_injection_why()}</p>
      <div class="flex flex-col gap-2">
        <label for="origin-in" class="text-sm font-medium text-strong">{m.sx_settings_origins()}</label>
        <div class="flex gap-2">
          <Input id="origin-in" bind:value={originInput} placeholder="https://plausible.io" aria-describedby="origin-help origin-err" aria-invalid={originError ? 'true' : undefined} data-testid="origin-input" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), tryAddOrigin())} />
          <Button variant="outline" onclick={tryAddOrigin} data-testid="origin-add">{m.sx_add()}</Button>
        </div>
        <p id="origin-help" class="text-xs text-muted">{m.sx_settings_origins_help()}</p>
        {#if originError}<p id="origin-err" role="alert" class="text-xs text-danger-text" data-testid="origin-error">{originError}</p>{/if}
        {#if form.code_injection_script_origins.length}
          <ul class="flex flex-wrap gap-2" data-testid="origin-list">
            {#each form.code_injection_script_origins as o (o)}
              <li class="flex items-center gap-1 rounded-pill bg-surface-muted py-0.5 pr-1 pl-3 text-sm"><span class="font-mono text-xs">{o}</span><Button variant="ghost" size="icon" class="size-6" aria-label={m.sx_origin_remove({ origin: o })} onclick={() => (form.code_injection_script_origins = form.code_injection_script_origins.filter((x) => x !== o))}><Trash class="size-3.5" aria-hidden="true" /></Button></li>
            {/each}
          </ul>
        {:else}<p class="text-sm text-muted">{m.sx_settings_origins_none()}</p>{/if}
      </div>
      {#each ['header', 'footer'] as const as where (where)}
        <div class="flex flex-col gap-2">
          <label for="script-{where}" class="text-sm font-medium text-strong">{where === 'header' ? m.sx_settings_header_scripts() : m.sx_settings_footer_scripts()}</label>
          <div class="flex gap-2">
            <Input id="script-{where}" bind:value={scriptInput[where]} placeholder="https://plausible.io/js/script.js" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), tryAddScript(where))} />
            <Button variant="outline" onclick={() => tryAddScript(where)}>{m.sx_add()}</Button>
          </div>
          {#if scriptError[where]}<p role="alert" class="text-xs text-danger-text">{scriptError[where]}</p>{/if}
          <ul class="flex flex-col gap-1">
            {#each form[`${where}_scripts`] as u (u)}
              <li class="flex items-center justify-between gap-2 rounded-card bg-surface-muted px-3 py-1 font-mono text-xs"><span class="truncate" title={u}>{u}</span><Button variant="ghost" size="icon" class="size-6" aria-label={m.sx_remove()} onclick={() => (form[`${where}_scripts`] = form[`${where}_scripts`].filter((x) => x !== u))}><Trash class="size-3.5" aria-hidden="true" /></Button></li>
            {/each}
          </ul>
        </div>
      {/each}
      {#if strayScripts.length}<p role="alert" class="text-sm text-danger-text">{m.sx_settings_stray({ count: strayScripts.length })}</p>{/if}
    </Card>

    <div class="flex items-center justify-end gap-3">
      {#if changed.length}<span class="text-sm text-muted">{m.sx_settings_unsaved({ count: changed.length })}</span>{/if}
      <Button type="submit" disabled={!canSave} data-testid="settings-save">{m.sx_save()}</Button>
    </div>
  </form>
{/if}
