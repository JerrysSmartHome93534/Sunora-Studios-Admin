<script lang="ts">
  import Upload from '@lucide/svelte/icons/upload';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { errorText, report } from '#lib/structure/errors.ts';
  import { csvPreview, csvProblem, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, type CsvPreview, type ImportFormat } from './csv.ts';
  import type { ImportStaged, ImportStatus } from './types.ts';

  /** CSV import in three steps: read the file here and show what will be read, send it to staging and show the result, then commit. */
  let { onchanged }: { onchanged: () => void } = $props();
  let format = $state<ImportFormat>('generic');
  let csv = $state('');
  let fileName = $state('');
  let preview = $state<CsvPreview | null>(null);
  let staged = $state<ImportStaged | null>(null);
  let status = $state<ImportStatus | null>(null);
  let result = $state<{ promoted: number; skipped: number } | null>(null);
  let busy = $state(false);
  let error = $state('');
  const formats = $derived([
    { value: 'generic', label: m.au_imp_generic() },
    { value: 'linkedin', label: m.au_imp_linkedin() },
  ]);
  const problem = $derived(preview ? csvProblem(csv, preview) : null);

  function reset(): void {
    csv = '';
    fileName = '';
    preview = null;
    staged = null;
    status = null;
    result = null;
    error = '';
  }
  async function choose(f: File | undefined): Promise<void> {
    if (!f) return;
    reset();
    if (f.size > IMPORT_MAX_BYTES) {
      error = t('au_imp_p_too_large', { max: IMPORT_MAX_BYTES / 1024 / 1024 });
      return;
    }
    fileName = f.name;
    csv = await f.text();
    reparse();
  }
  function reparse(): void {
    preview = csv ? csvPreview(csv, format) : null;
  }
  async function stage(): Promise<void> {
    if (!preview || problem) return;
    busy = true;
    error = '';
    try {
      staged = await api.post<ImportStaged>('/api/contacts/import', { csv, format });
      status = await api.get<ImportStatus>(`/api/contacts/import/${staged.batch_uuid}`);
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = errorText(e);
    } finally {
      busy = false;
    }
  }
  async function commit(): Promise<void> {
    if (!staged) return;
    busy = true;
    try {
      let promoted = 0;
      let skipped = 0;
      for (let i = 0; i < 20; i++) {
        const r = await api.post<{ promoted: number; skipped: number; remaining: number }>(`/api/contacts/import/${staged.batch_uuid}/commit`);
        promoted += r.promoted;
        skipped += r.skipped;
        if (!r.remaining) break;
      }
      result = { promoted, skipped };
      status = await api.get<ImportStatus>(`/api/contacts/import/${staged.batch_uuid}`);
      toasts.push(m.au_imp_done({ n: promoted }), 'success');
      onchanged();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  async function discard(): Promise<void> {
    if (!staged) return reset();
    busy = true;
    try {
      await api.delete(`/api/contacts/import/${staged.batch_uuid}`);
      toasts.push(m.au_imp_discarded(), 'success');
      reset();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-4" data-testid="import">
  <p class="max-w-prose text-sm text-muted">{m.au_imp_help({ rows: IMPORT_MAX_ROWS })}</p>
  {#if !staged}
    <div class="flex flex-wrap items-end gap-3">
      <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_imp_format()}</span><Select label={m.au_imp_format()} options={formats} bind:value={format} onchange={() => queueMicrotask(reparse)} /></div>
      <label class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-card border border-line bg-surface px-4 text-sm font-medium hover:bg-surface-muted focus-within:outline-2 focus-within:outline-ring">
        <Upload class="size-4" aria-hidden="true" />{m.au_imp_choose()}
        <input type="file" class="sr-only" accept=".csv,text/csv" data-testid="import-file" onchange={(e) => void choose(e.currentTarget.files?.[0])} />
      </label>
      {#if fileName}<span class="text-sm text-muted" data-testid="import-name">{fileName}</span>{/if}
    </div>
    {#if preview}
      <section class="flex flex-col gap-2" aria-labelledby="imp-cols">
        <h3 id="imp-cols" class="text-sm font-semibold text-strong">{m.au_imp_columns()}</h3>
        <ul class="flex flex-wrap gap-2" data-testid="import-columns">
          {#each preview.columns as c, i (i)}
            <li><Badge tone={c.field ? 'ok' : 'neutral'}>{c.column || '—'} → {c.field ? t(`au_imp_f_${c.field}`) : m.au_imp_ignored()}</Badge></li>
          {/each}
        </ul>
        {#if preview.rows.length}
          <Table caption={m.au_imp_first_rows()}>
            <thead><tr>{#each preview.columns as c, i (i)}<th>{c.column || '—'}</th>{/each}</tr></thead>
            <tbody data-testid="import-preview">{#each preview.rows as r, ri (ri)}<tr>{#each preview.columns as _c, ci (ci)}<td class="max-w-48 truncate" title={r[ci] ?? ''}>{r[ci] ?? ''}</td>{/each}</tr>{/each}</tbody>
          </Table>
        {/if}
        <p class="text-sm text-muted">{m.au_imp_total({ n: preview.total })}</p>
        {#if problem}<p role="alert" class="text-sm text-danger-text" data-testid="import-problem">{t(`au_imp_p_${problem}`, { rows: IMPORT_MAX_ROWS, max: IMPORT_MAX_BYTES / 1024 / 1024 })}</p>{/if}
        <div class="flex gap-2"><Button disabled={busy || !!problem} onclick={() => void stage()} data-testid="import-stage">{m.au_imp_stage()}</Button><Button variant="outline" onclick={reset}>{m.sx_cancel()}</Button></div>
      </section>
    {/if}
  {:else if status}
    <section class="flex flex-col gap-3" aria-labelledby="imp-stage" data-testid="import-staged">
      <h3 id="imp-stage" class="text-sm font-semibold text-strong">{result ? m.au_imp_result() : m.au_imp_staged()}</h3>
      <dl class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {#each Object.entries(status.counts) as [k, n] (k)}
          <div class="rounded-card border border-line bg-surface px-3 py-2"><dt class="text-xs text-muted">{t(`au_imp_s_${k}`)}</dt><dd class="text-xl font-bold text-strong tabular-nums" data-testid="import-count-{k}">{n}</dd></div>
        {/each}
      </dl>
      {#if status.issues.length}
        <Table caption={m.au_imp_issues()}>
          <thead><tr><th>{m.au_imp_row()}</th><th>{m.au_col_status()}</th><th>{m.au_imp_why()}</th></tr></thead>
          <tbody>{#each status.issues as i (i.row_number)}<tr><td class="tabular-nums">{i.row_number}</td><td>{t(`au_imp_s_${i.status}`)}</td><td>{t(`au_imp_why_${i.message}`)}</td></tr>{/each}</tbody>
        </Table>
      {/if}
      <p class="text-sm text-muted">{result ? m.au_imp_result_note({ promoted: result.promoted, skipped: result.skipped }) : m.au_imp_commit_note()}</p>
      <div class="flex gap-2">
        {#if !result}<Button disabled={busy || !(status.counts.pending ?? 0)} onclick={() => void commit()} data-testid="import-commit">{m.au_imp_commit()}</Button>{/if}
        <Button variant="outline" disabled={busy} onclick={() => (result ? reset() : void discard())} data-testid="import-discard">{result ? m.au_imp_another() : m.au_imp_discard()}</Button>
      </div>
    </section>
  {/if}
  {#if error}<p role="alert" class="text-sm text-danger-text" data-testid="import-error">{error}</p>{/if}
</div>
