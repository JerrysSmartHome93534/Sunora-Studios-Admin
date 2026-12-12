<script lang="ts">
  import { untrack } from 'svelte';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ClipboardList from '@lucide/svelte/icons/clipboard-list';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { page } from '$app/state';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Switch from '#lib/components/ui/Switch.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { takeCreateFlag } from '#lib/create-flag.ts';
  import { m, t } from '#lib/i18n.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import FormPreview from '#lib/audience/FormPreview.svelte';
  import { blankField, checkDrafts, draftsValid, effectiveMax, fromSpec, FIELD_TYPES, nameFromLabel, toSpec, type FieldDraft, type FieldType, type Labels } from '#lib/audience/forms.ts';
  import LocaleFields from '#lib/audience/LocaleFields.svelte';
  import type { FormEntry } from '#lib/audience/types.ts';

  let forms = $state<FormEntry[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      forms = (await api.get<{ items: FormEntry[] }>('/api/forms', { site: scope.site })).items;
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

  // ---- editor ----
  let editing = $state(false);
  let current = $state<FormEntry | null>(null);
  let display = $state('');
  let code = $state('');
  let codeTouched = $state(false);
  let turnstile = $state(true);
  let success = $state<Labels>({});
  let notify = $state('');
  let drafts = $state<FieldDraft[]>([]);
  let previewLocale = $state('');
  let touched = $state<Record<string, boolean>>({});

  const locales = $derived(scope.locales);
  const defaultLocale = $derived(session.data?.sites.find((s) => s.site_code === scope.site)?.default_locale ?? locales[0] ?? 'en');
  const checks = $derived(checkDrafts(drafts, defaultLocale));
  const codeBad = $derived(!current && !/^[a-z0-9_]{1,40}$/.test(code));
  const notifyBad = $derived(notify.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notify.trim()));
  const canSave = $derived(!busy && display.trim() !== '' && !codeBad && !notifyBad && draftsValid(drafts, defaultLocale));
  const typeOptions = $derived(FIELD_TYPES.map((v) => ({ value: v, label: t(`au_ft_${v}`) })));
  const otherLocales = $derived(locales.filter((l) => l !== defaultLocale));

  function startNew(): void {
    current = null;
    display = '';
    code = '';
    codeTouched = false;
    turnstile = true;
    success = {};
    notify = '';
    drafts = [
      { ...blankField('text'), name: 'name', label: { [defaultLocale]: m.au_tpl_name() }, required: true },
      { ...blankField('email'), name: 'email', label: { [defaultLocale]: m.au_tpl_email() }, required: true },
      { ...blankField('textarea'), name: 'message', label: { [defaultLocale]: m.au_tpl_message() }, required: true },
    ];
    previewLocale = defaultLocale;
    touched = {};
    editing = true;
  }
  $effect(() => {
    if (takeCreateFlag(page.url)) untrack(startNew);
  });
  function startEdit(f: FormEntry): void {
    current = f;
    display = f.display;
    code = f.form_code;
    turnstile = f.settings.turnstile !== false;
    success = { ...(f.settings.success_message ?? {}) };
    notify = f.settings.notify_to ?? '';
    drafts = f.fields.map((x) => fromSpec(x));
    previewLocale = defaultLocale;
    touched = {};
    editing = true;
  }
  $effect(() => {
    const d = display;
    untrack(() => {
      if (editing && !current && !codeTouched) code = nameFromLabel(d).slice(0, 40);
    });
  });

  function addField(type: FieldType = 'text'): void {
    drafts = [...drafts, blankField(type)];
  }
  function move(i: number, d: -1 | 1): void {
    const j = i + d;
    if (j < 0 || j >= drafts.length) return;
    const c = [...drafts];
    [c[i], c[j]] = [c[j]!, c[i]!];
    drafts = c;
  }
  function remove(id: string): void {
    drafts = drafts.filter((d) => d.id !== id);
  }
  /** Until a person edits the name by hand it follows the label. */
  function labelInput(d: FieldDraft, v: string): void {
    d.label = { ...d.label, [defaultLocale]: v };
    if (!touched[d.id]) d.name = nameFromLabel(v);
  }
  function setType(d: FieldDraft, v: string): void {
    d.type = v as FieldType;
    if (d.type === 'select' && !d.options.length) d.options = [{ value: '', label: {} }];
    if (d.type !== 'select') d.options = [];
    if (d.type === 'checkbox') d.maxLength = '';
    if (d.name === 'email' && d.type !== 'email') d.name = '';
  }

  async function save(): Promise<void> {
    if (!canSave) return;
    busy = true;
    const settings = { turnstile, ...(Object.values(success).some((v) => v.trim()) ? { success_message: Object.fromEntries(Object.entries(success).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])) } : {}), ...(notify.trim() ? { notify_to: notify.trim() } : {}) };
    const fields = drafts.map(toSpec);
    try {
      if (current) await api.patch(`/api/forms/${current.uuid}`, { row_version: current.row_version, display: display.trim(), fields, settings });
      else await api.post('/api/forms', { site: scope.site, form_code: code, display: display.trim(), fields, settings });
      toasts.push(m.au_form_saved(), 'success');
      editing = false;
      await load();
    } catch (e) {
      if (report(e)) {
        editing = false;
        await load();
      }
    } finally {
      busy = false;
    }
  }

  let del = $state<FormEntry | null>(null);
  let delOpen = $state(false);
  async function remove_(): Promise<void> {
    if (!del) return;
    busy = true;
    try {
      await api.delete(`/api/forms/${del.uuid}?row_version=${del.row_version}`);
      toasts.push(m.au_form_deleted(), 'success');
      delOpen = false;
      await load();
    } catch (e) {
      report(e);
      delOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }
  const inboxHref = (f: FormEntry): string => {
    const q = new URLSearchParams({ site: f.site_code, form: f.form_code });
    return `/messages?${q.toString()}`;
  };
  const problemText = (p: string): string => t(`au_fp_${p}`);
</script>

<PageHead title={t('sec_forms')} lede={t('help_forms')}>
  {#snippet actions()}{#if !editing}<Button onclick={startNew} data-testid="form-new"><Plus class="size-4" aria-hidden="true" />{m.au_form_new()}</Button>{/if}{/snippet}
</PageHead>
<HelpNote id="forms">
  <p>{m.au_forms_help_1()}</p>
  <p>{m.au_forms_help_2()}</p>
  <p>{m.au_forms_help_3()}</p>
</HelpNote>
<ScopeNote language={false} />

{#if editing}
  <form
    class="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
    data-testid="form-editor"
    onsubmit={(e) => {
      e.preventDefault();
      void save();
    }}
  >
    <div class="flex min-w-0 flex-col gap-4">
      <Panel title={current ? m.au_form_edit() : m.au_form_create()}>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label={m.au_form_name()} id="f-display" help={m.au_form_name_help()}><Input id="f-display" bind:value={display} maxlength={200} required data-testid="f-display" /></Field>
          <Field label={m.au_form_code()} id="f-code" help={current ? m.au_form_code_fixed() : m.au_form_code_help()} error={code && codeBad ? m.au_form_code_bad() : null}>
            <Input id="f-code" bind:value={code} maxlength={40} disabled={!!current} oninput={() => (codeTouched = true)} data-testid="f-code" />
          </Field>
        </div>
        <div class="flex items-center gap-2"><Switch bind:checked={turnstile} label={m.au_turnstile()} /><span class="text-sm font-medium text-strong">{m.au_turnstile()}</span></div>
        <p class="-mt-1 text-xs text-muted">{m.au_turnstile_help()}</p>
        <Field label={m.au_notify()} id="f-notify" help={m.au_notify_help()} error={notifyBad ? m.au_notify_bad() : null}><Input id="f-notify" type="email" bind:value={notify} maxlength={320} data-testid="f-notify" /></Field>
        <LocaleFields label={m.au_success()} id="f-success" bind:values={success} {locales} multiline help={m.au_success_help()} />
      </Panel>

      <Panel title={m.au_fields()}>
        {#if checks.listEmpty}<p class="text-sm text-danger-text" role="alert">{m.au_fp_list_empty()}</p>{/if}
        {#if checks.tooMany}<p class="text-sm text-danger-text" role="alert">{m.au_fp_too_many()}</p>{/if}
        <ol class="flex flex-col gap-3" data-testid="field-list">
          {#each drafts as d, i (d.id)}
            {@const probs = checks.byId[d.id] ?? []}
            <li class="flex flex-col gap-3 rounded-card border border-line p-3" data-field={d.name} data-testid="field-row">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-semibold text-strong">{m.au_field_n({ n: i + 1 })}</span>
                <div class="flex gap-1">
                  <Button variant="ghost" size="icon" disabled={i === 0} onclick={() => move(i, -1)} aria-label={m.au_field_up({ n: i + 1 })}><ArrowUp class="size-4" aria-hidden="true" /></Button>
                  <Button variant="ghost" size="icon" disabled={i === drafts.length - 1} onclick={() => move(i, 1)} aria-label={m.au_field_down({ n: i + 1 })}><ArrowDown class="size-4" aria-hidden="true" /></Button>
                  <Button variant="ghost" size="icon" onclick={() => remove(d.id)} aria-label={m.au_field_remove({ n: i + 1 })} data-testid="field-remove"><Trash2 class="size-4" aria-hidden="true" /></Button>
                </div>
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                <Field label="{m.au_field_label()} ({defaultLocale.toUpperCase()})" id="fl-{d.id}"><Input id="fl-{d.id}" value={d.label[defaultLocale] ?? ''} oninput={(e) => labelInput(d, e.currentTarget.value)} maxlength={200} data-testid="field-label" /></Field>
                <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_field_type()}</span><Select label={m.au_field_type()} options={typeOptions} value={d.type} onchange={(v) => setType(d, v)} class="w-full" /></div>
                <Field label={m.au_field_name()} id="fn-{d.id}" help={m.au_field_name_help()}><Input id="fn-{d.id}" bind:value={d.name} oninput={() => (touched[d.id] = true)} maxlength={40} data-testid="field-name" /></Field>
                {#if d.type !== 'checkbox'}
                  <Field label={m.au_field_max()} id="fm-{d.id}" help={m.au_field_max_help({ n: effectiveMax(d) ?? 0 })}><Input id="fm-{d.id}" type="number" min="1" max="20000" bind:value={d.maxLength} data-testid="field-max" /></Field>
                {/if}
              </div>
              <div class="flex items-center gap-2"><Switch bind:checked={d.required} label={m.au_field_required()} /><span class="text-sm">{m.au_field_required()}</span></div>
              {#if d.type === 'select'}
                <fieldset class="flex flex-col gap-2 rounded-card border border-line px-3 pt-1 pb-3">
                  <legend class="px-1 text-sm font-medium text-strong">{m.au_options()}</legend>
                  {#each d.options as o, oi (oi)}
                    <div class="flex flex-wrap items-end gap-2">
                      <Field label={m.au_option_value()} id="ov-{d.id}-{oi}"><Input id="ov-{d.id}-{oi}" bind:value={o.value} maxlength={200} data-testid="option-value" /></Field>
                      <Field label="{m.au_option_label()} ({defaultLocale.toUpperCase()})" id="ol-{d.id}-{oi}"><Input id="ol-{d.id}-{oi}" value={o.label[defaultLocale] ?? ''} oninput={(e) => (o.label = { ...o.label, [defaultLocale]: e.currentTarget.value })} maxlength={200} /></Field>
                      <Button variant="ghost" size="icon" onclick={() => (d.options = d.options.filter((_, k) => k !== oi))} aria-label={m.au_option_remove()}><Trash2 class="size-4" aria-hidden="true" /></Button>
                    </div>
                  {/each}
                  <div><Button variant="outline" size="sm" onclick={() => (d.options = [...d.options, { value: '', label: {} }])} data-testid="option-add">{m.au_option_add()}</Button></div>
                </fieldset>
              {/if}
              {#if otherLocales.length}
                <details class="text-sm">
                  <summary class="cursor-pointer text-muted">{m.au_field_translations()}</summary>
                  <div class="mt-2 flex flex-col gap-2">
                    {#each otherLocales as loc (loc)}
                      <Field label="{m.au_field_label()} ({loc.toUpperCase()})" id="flt-{d.id}-{loc}"><Input id="flt-{d.id}-{loc}" value={d.label[loc] ?? ''} oninput={(e) => (d.label = { ...d.label, [loc]: e.currentTarget.value })} maxlength={200} /></Field>
                    {/each}
                  </div>
                </details>
              {/if}
              {#if probs.length}
                <ul class="text-xs text-danger-text" role="alert">{#each probs as p (p)}<li>{problemText(p)}</li>{/each}</ul>
              {/if}
            </li>
          {/each}
        </ol>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" onclick={() => addField('text')} data-testid="field-add"><Plus class="size-4" aria-hidden="true" />{m.au_field_add()}</Button>
          <Button variant="outline" onclick={() => addField('select')} data-testid="field-add-select">{m.au_field_add_select()}</Button>
          <Button variant="outline" onclick={() => addField('checkbox')} data-testid="field-add-checkbox">{m.au_field_add_checkbox()}</Button>
        </div>
      </Panel>
      <div class="flex justify-end gap-2">
        <Button variant="outline" onclick={() => (editing = false)} data-testid="form-cancel">{m.sx_cancel()}</Button>
        <Button type="submit" disabled={!canSave} data-testid="form-save">{m.au_form_save()}</Button>
      </div>
    </div>

    <div class="min-w-0 xl:sticky xl:top-4 xl:self-start">
      <Panel title={m.au_form_preview()}>
        {#if locales.length > 1}
          <div class="flex flex-wrap gap-1" role="group" aria-label={m.au_preview_language()}>
            {#each locales as loc (loc)}
              <button type="button" class="rounded-card border border-line px-2 py-1 text-xs aria-pressed:border-ring aria-pressed:bg-surface-muted" aria-pressed={previewLocale === loc} onclick={() => (previewLocale = loc)}>{loc.toUpperCase()}</button>
            {/each}
          </div>
        {/if}
        <FormPreview fields={drafts} locale={previewLocale || defaultLocale} {turnstile} />
        <p class="text-xs text-muted">{m.au_preview_note()}</p>
      </Panel>
    </div>
  </form>
{:else if error && !forms.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !forms.length}
  <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else if !forms.length}
  <Empty icon={ClipboardList} title={m.au_forms_empty()} hint={m.au_forms_empty_hint()}><Button onclick={startNew}>{m.au_form_new()}</Button></Empty>
{:else}
  <Table caption={m.au_forms_table()}>
    <thead><tr><th>{m.au_form_name()}</th><th>{m.au_form_code()}</th><th>{m.au_fields()}</th><th>{m.au_turnstile_short()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
    <tbody data-testid="form-rows">
      {#each forms as f (f.uuid)}
        <tr data-code={f.form_code}>
          <td class="font-medium text-strong">{f.display}</td>
          <td class="font-mono text-xs">{f.form_code}</td>
          <td class="tabular-nums">{f.fields.length}</td>
          <td><Badge tone={f.settings.turnstile === false ? 'warn' : 'ok'}>{f.settings.turnstile === false ? m.au_off() : m.au_on()}</Badge></td>
          <td class="text-right">
            <span class="inline-flex flex-wrap justify-end gap-2">
              <a class="inline-flex h-8 items-center rounded-card border border-line px-3 text-sm hover:bg-surface-muted" href={inboxHref(f)} data-testid="form-submissions">{m.au_form_submissions()}</a>
              <Button variant="outline" size="sm" onclick={() => startEdit(f)} data-testid="form-edit">{m.au_edit()}</Button>
              <Button variant="outline" size="sm" onclick={() => ((del = f), (delOpen = true))} data-testid="form-delete">{m.au_delete()}</Button>
            </span>
          </td>
        </tr>
      {/each}
    </tbody>
  </Table>
{/if}

<ConfirmDialog bind:open={delOpen} title={m.au_form_delete_title()} confirmLabel={m.au_delete()} danger {busy} onconfirm={remove_}><p>{m.au_form_delete_body({ name: del?.display ?? '' })}</p></ConfirmDialog>
