<script lang="ts">
  import { untrack } from 'svelte';
  import CornerUpRight from '@lucide/svelte/icons/corner-up-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { page } from '$app/state';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { takeCreateFlag } from '#lib/create-flag.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import type { NotFoundSuggestion, Redirect } from '#lib/structure/types.ts';

  const locale = getLocale();
  let redirects = $state<Redirect[]>([]);
  let suggestions = $state<NotFoundSuggestion[]>([]);
  let sugSource = $state<string>('unavailable');
  let showInactive = $state(false);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const [r, s] = await Promise.all([
        api.get<{ redirects: Redirect[] }>('/api/redirects', { site: scope.site, inactive: showInactive ? 1 : null }),
        api.get<{ source: string; suggestions: NotFoundSuggestion[] }>('/api/redirects/404-suggestions', { site: scope.site, limit: 25 }),
      ]);
      redirects = r.redirects;
      suggestions = s.suggestions;
      sugSource = s.source;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  let key = $state('');
  $effect(() => {
    const k = `${scope.site}|${showInactive}`;
    untrack(() => {
      if (scope.ready && k !== key) {
        key = k;
        void load();
      }
    });
  });

  // --- add
  let addOpen = $state(false);
  let from = $state('');
  let to = $state('');
  let status = $state('301');
  const fromBad = $derived(from !== '' && !/^\/[^\s?#]*$/.test(from));
  const toBad = $derived(to !== '' && !((/^\/[^\s]*$/.test(to) && !to.startsWith('//')) || /^https:\/\/[^\s]+$/.test(to)));
  const statusOptions = ['301', '302', '307', '308'].map((v) => ({ value: v, label: `${v} ${t(`sx_redirect_status_${v}`)}` }));
  function openAdd(f = '', tt = ''): void {
    from = f;
    to = tt;
    status = '301';
    addOpen = true;
  }
  $effect(() => {
    if (takeCreateFlag(page.url)) untrack(() => openAdd());
  });
  async function add(): Promise<void> {
    if (!from || !to || fromBad || toBad) return;
    busy = true;
    try {
      await api.post('/api/redirects', { site: scope.site, from_path: from, to, http_status: Number(status) });
      addOpen = false;
      toasts.push(m.sx_redirect_added(), 'success');
      await load();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }

  // --- deactivate
  let off = $state<Redirect | null>(null);
  let offOpen = $state(false);
  async function deactivate(): Promise<void> {
    if (!off) return;
    busy = true;
    try {
      await api.delete(`/api/redirects/${off.uuid}?row_version=${off.row_version}`);
      offOpen = false;
      toasts.push(m.sx_redirect_deactivated(), 'success');
      await load();
    } catch (e) {
      report(e);
      offOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }
  const when = (iso: string): string => new Date(iso).toLocaleDateString(locale);
</script>

<PageHead title={t('sec_redirects')} lede={t('help_redirects')}>
  {#snippet actions()}<Button onclick={() => openAdd()} data-testid="add-redirect"><Plus class="size-4" aria-hidden="true" />{m.sx_redirect_add()}</Button>{/snippet}
</PageHead>
<HelpNote id="redirects">
  <p>{m.sx_redirect_help_1()}</p>
  <p>{m.sx_redirect_help_2()}</p>
</HelpNote>
<ScopeNote language={false} />

{#if error && !redirects.length}
  <LoadError detail={error} onretry={() => load()} />
{:else}
  <div class="flex flex-col gap-4">
    <Panel title={m.sx_redirect_list()} id="redirects-list" actions={listActions}>
      {#if loading && !redirects.length}
        <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {:else if !redirects.length}
        <Empty icon={CornerUpRight} title={m.sx_redirect_empty()} hint={m.sx_redirect_empty_hint()} />
      {:else}
        <Table caption={m.sx_redirect_list()}>
          <thead><tr><th>{m.sx_redirect_from()}</th><th>{m.sx_redirect_to()}</th><th>{m.sx_redirect_code()}</th><th>{m.sx_col_source()}</th><th>{m.sx_col_state()}</th><th>{m.sx_col_created()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
          <tbody data-testid="redirect-rows">
            {#each redirects as r (r.uuid)}
              <tr data-from={r.from_path} data-active={r.active}>
                <td class="font-mono text-xs">{r.from_path}</td>
                <td class="max-w-xs truncate font-mono text-xs" title={r.to}>{r.to}</td>
                <td class="tabular-nums">{r.http_status}</td>
                <td><Badge>{r.source === 'manual' ? m.sx_redirect_manual() : m.sx_redirect_auto()}</Badge></td>
                <td><Badge tone={r.active ? 'ok' : 'neutral'}>{r.active ? m.sx_redirect_active() : m.sx_redirect_inactive()}</Badge></td>
                <td class="text-xs text-muted">{when(r.created_at)}</td>
                <td class="text-right">{#if r.active}<Button variant="outline" size="sm" onclick={() => ((off = r), (offOpen = true))} data-testid="deactivate">{m.sx_redirect_deactivate()}</Button>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </Table>
      {/if}
    </Panel>

    <Panel title={m.sx_redirect_404()} id="redirects-404">
      <p class="text-sm text-muted">{m.sx_redirect_404_help()}</p>
      {#if sugSource === 'unavailable'}
        <p class="rounded-card border border-dashed border-line px-4 py-6 text-center text-muted" data-testid="404-unavailable">{m.sx_redirect_404_unavailable()}</p>
      {:else if !suggestions.length}
        <p class="py-6 text-center text-muted" data-testid="404-empty">{m.sx_redirect_404_empty()}</p>
      {:else}
        <Table caption={m.sx_redirect_404()}>
          <thead><tr><th>{m.sx_redirect_missed()}</th><th class="text-right">{m.sx_redirect_hits()}</th><th>{m.sx_redirect_suggested()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
          <tbody data-testid="404-rows">
            {#each suggestions as s (s.path)}
              <tr>
                <td class="font-mono text-xs">{s.path}</td>
                <td class="text-right tabular-nums">{s.hits}</td>
                <td>{#if s.suggestion}{s.suggestion.title} <span class="font-mono text-xs text-muted">{s.suggestion.path}</span>{:else}<span class="text-muted">{m.sx_redirect_no_match()}</span>{/if}</td>
                <td class="text-right"><Button variant="outline" size="sm" onclick={() => openAdd(s.path.split(/[?#]/)[0]!, s.suggestion?.path ?? '')} data-testid="create-from-404">{m.sx_redirect_create()}</Button></td>
              </tr>
            {/each}
          </tbody>
        </Table>
      {/if}
    </Panel>
  </div>
{/if}

{#snippet listActions()}
  <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={showInactive} data-testid="show-inactive" />{m.sx_redirect_show_inactive()}</label>
{/snippet}

<Dialog bind:open={addOpen} title={m.sx_redirect_add()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void add();
    }}
  >
    <Field label={m.sx_redirect_from()} id="r-from" help={m.sx_redirect_from_help()} error={fromBad ? m.sx_redirect_from_bad() : null}><Input id="r-from" bind:value={from} placeholder="/old-page/" data-testid="r-from" /></Field>
    <Field label={m.sx_redirect_to()} id="r-to" help={m.sx_redirect_to_help()} error={toBad ? m.sx_redirect_to_bad() : null}><Input id="r-to" bind:value={to} placeholder="/new-page/" data-testid="r-to" /></Field>
    <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.sx_redirect_code()}</span><Select label={m.sx_redirect_code()} options={statusOptions} bind:value={status} class="w-full" /></div>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (addOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !from || !to || fromBad || toBad} data-testid="r-save">{m.sx_redirect_add_btn()}</Button>
    </div>
  </form>
</Dialog>
<ConfirmDialog bind:open={offOpen} title={m.sx_redirect_deactivate()} confirmLabel={m.sx_redirect_deactivate()} danger {busy} onconfirm={deactivate}><p>{m.sx_redirect_deactivate_body({ from: off?.from_path ?? '' })}</p></ConfirmDialog>
