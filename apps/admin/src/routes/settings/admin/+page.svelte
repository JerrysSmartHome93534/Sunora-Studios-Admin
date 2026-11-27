<script lang="ts">
  import { onMount } from 'svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { fmtDateTime } from '#lib/charts/format.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';

  // GET /api/settings (packages/admin-core/src/modules/ops/settings.ts): read-only; setting values are never sent.
  interface SettingRow { setting_code: string; site_code?: string; modified_by: string | null; modified_at_utc: string | null }
  interface SettingsSummary {
    version: string;
    template_version: string | null;
    actor: string;
    auth_mode: 'access' | 'passkey';
    counts: Record<string, number>;
    config: { project_settings: SettingRow[]; site_settings: SettingRow[] };
  }

  const locale = getLocale();
  const COUNT_LABELS: Record<string, () => string> = {
    sites: m.count_sites, locales: m.count_locales, content_items: m.count_content_items, contacts: m.count_contacts,
    messages: m.count_messages, signups: m.count_signups, media: m.count_media,
  };
  let data = $state<SettingsSummary | null>(null);
  let error = $state<string | null>(null);
  let loadedAt = $state<string | null>(null);

  async function load(): Promise<void> {
    error = null;
    try {
      data = await api.get<SettingsSummary>('/api/settings');
      loadedAt = new Date().toISOString();
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    }
  }
  onMount(() => void load());
  const changes = $derived(data ? [...data.config.project_settings, ...data.config.site_settings] : []);
</script>

<PageHead title={t('sec_admin_settings')} lede={t('help_admin_settings')} />

{#if error && !data}
  <LoadError detail={error} onretry={() => load()} />
{:else if !data}
  <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else}
  <div class="grid gap-4 lg:grid-cols-2">
    <Panel title={m.panel_about()} source={m.src_settings()} asOf={loadedAt} id="about">
      <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2" data-testid="about">
        <dt class="text-muted">{m.about_site_version()}</dt>
        <dd class="font-mono text-strong" data-testid="site-version">v{data.version}</dd>
        <dt class="text-muted">{m.about_template_version()}</dt>
        <dd class="font-mono text-strong" data-testid="template-version">{data.template_version ? `v${data.template_version}` : '—'}</dd>
        <dt class="text-muted">{m.about_signed_in()}</dt>
        <dd class="text-strong">{data.actor}</dd>
        <dt class="text-muted">{m.about_auth()}</dt>
        <dd class="text-strong">{data.auth_mode === 'passkey' ? m.about_auth_passkey() : m.about_auth_access()}</dd>
      </dl>
      <p class="mt-3 text-sm text-muted">{m.about_upgrade_hint()}</p>
    </Panel>

    <Panel title={m.panel_record_counts()} id="counts">
      <Table caption={m.panel_record_counts()}>
        <tbody>
          {#each Object.entries(data.counts) as [key, n] (key)}
            <tr><th scope="row" class="font-normal text-muted">{COUNT_LABELS[key]?.() ?? key}</th><td class="text-right tabular-nums text-strong">{n.toLocaleString(locale)}</td></tr>
          {/each}
        </tbody>
      </Table>
    </Panel>
  </div>

  <Panel title={m.panel_settings_history()} id="settings-history">
    {#if !changes.length}
      <p class="py-6 text-center text-muted">{m.empty_settings()}</p>
    {:else}
      <Table caption={m.panel_settings_history()}>
        <thead><tr><th>{m.col_setting()}</th><th>{m.col_site()}</th><th>{m.col_by()}</th><th>{m.col_changed()}</th></tr></thead>
        <tbody>
          {#each changes as r (`${r.site_code ?? ''}:${r.setting_code}`)}
            <tr>
              <td class="font-mono text-xs text-strong">{r.setting_code}</td>
              <td>{r.site_code ?? '—'}</td>
              <td>{r.modified_by ?? '—'}</td>
              <td class="whitespace-nowrap">{r.modified_at_utc ? fmtDateTime(r.modified_at_utc, locale) : '—'}</td>
            </tr>
          {/each}
        </tbody>
      </Table>
    {/if}
  </Panel>
{/if}
