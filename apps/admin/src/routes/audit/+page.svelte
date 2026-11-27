<script lang="ts">
  import { onMount } from 'svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { fmtDateTime } from '#lib/charts/format.ts';
  import type { AuditRow, Paged } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';

  const locale = getLocale();
  let table = $state('');
  let actor = $state('');
  let applied = $state({ table: '', actor: '' });
  let items = $state<AuditRow[]>([]);
  let next = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let loadedAt = $state<string | null>(null);
  let seq = 0;

  async function load(more = false): Promise<void> {
    const id = ++seq;
    loading = true;
    error = null;
    try {
      const r = await api.get<Paged<AuditRow>>('/api/audit', { limit: 25, table: applied.table, actor: applied.actor, cursor: more ? next : null });
      if (id !== seq) return;
      items = more ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
      loadedAt = new Date().toISOString();
    } catch (e) {
      if (id === seq && !(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      if (id === seq) loading = false;
    }
  }
  function apply(e: Event): void {
    e.preventDefault();
    applied = { table: table.trim(), actor: actor.trim() };
    void load();
  }
  function clear(): void {
    table = '';
    actor = '';
    applied = { table: '', actor: '' };
    void load();
  }
  onMount(() => void load());
  const detail = (d: unknown): string => {
    const s = JSON.stringify(d ?? {});
    return s === '{}' ? '—' : s.length > 120 ? `${s.slice(0, 119)}…` : s;
  };
</script>

<PageHead title={t('sec_audit')} lede={t('help_audit')} />

<form class="mb-4 flex flex-wrap items-end gap-3" onsubmit={apply} aria-label={m.audit_filters()} data-testid="audit-filters">
  <label class="flex flex-col gap-1 text-sm text-muted"
    >{m.audit_table()}
    <Input bind:value={table} placeholder="content_item" class="w-48" name="table" />
  </label>
  <label class="flex flex-col gap-1 text-sm text-muted"
    >{m.audit_actor()}
    <Input bind:value={actor} placeholder="name@example.com" class="w-56" name="actor" />
  </label>
  <Button type="submit" size="sm">{m.apply()}</Button>
  {#if applied.table || applied.actor}<Button variant="ghost" size="sm" onclick={clear}>{m.clear()}</Button>{/if}
</form>

{#if error && !items.length}
  <LoadError detail={error} onretry={() => load()} />
{:else}
  <Panel title={m.panel_audit()} source={m.src_audit()} asOf={loadedAt} id="audit">
    {#if loading && !items.length}
      <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {:else if !items.length}
      <p class="py-6 text-center text-muted">{m.empty_audit()}</p>
    {:else}
      <Table caption={m.panel_audit()}>
        <thead><tr><th>{m.col_when()}</th><th>{m.audit_actor()}</th><th>{m.col_action()}</th><th>{m.audit_table()}</th><th>{m.col_detail()}</th></tr></thead>
        <tbody>
          {#each items as r (r.audit_log_key)}
            <tr>
              <td class="whitespace-nowrap">{fmtDateTime(r.at_utc, locale)}</td>
              <td class="break-all">{r.actor}{#if r.is_test}<Badge class="ml-1">{m.badge_test()}</Badge>{/if}</td>
              <td class="font-mono text-xs text-strong">{r.action_code}</td>
              <td class="font-mono text-xs">{r.table_name ?? '—'}</td>
              <td class="max-w-sm font-mono text-xs break-all text-muted">{detail(r.detail)}</td>
            </tr>
          {/each}
        </tbody>
      </Table>
      <div class="flex items-center gap-3">
        {#if next}<Button variant="outline" size="sm" onclick={() => load(true)} disabled={loading}>{m.load_more()}</Button>{/if}
        <span class="text-sm text-muted">{m.audit_shown({ count: items.length })}</span>
      </div>
    {/if}
  </Panel>
{/if}
