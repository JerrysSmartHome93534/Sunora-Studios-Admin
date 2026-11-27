<script lang="ts">
  import { m } from '#lib/i18n.ts';
  import { effectiveMax, labelFor, type FieldDraft } from './forms.ts';

  /** What visitors will see: the fields in order, in one language, not clickable. The site's own theme styles the real one. */
  let { fields, locale, turnstile, submitLabel }: { fields: FieldDraft[]; locale: string; turnstile: boolean; submitLabel?: string } = $props();
  const uid = $props.id();
</script>

<form class="flex flex-col gap-3 rounded-card border border-line bg-surface p-4" aria-label={m.au_form_preview()} data-testid="form-preview" onsubmit={(e) => e.preventDefault()}>
  {#each fields as f, i (f.id)}
    {@const label = labelFor(f.label, locale, f.name || m.au_field_unnamed())}
    {@const id = `${uid}-${i}`}
    {#if f.type === 'checkbox'}
      <label class="flex items-start gap-2 text-sm"><input type="checkbox" disabled class="mt-1" /><span>{label}{#if f.required}<span aria-hidden="true"> *</span>{/if}</span></label>
    {:else}
      <div class="flex flex-col gap-1">
        <label for={id} class="text-sm font-medium text-strong">{label}{#if f.required}<span aria-hidden="true"> *</span>{/if}</label>
        {#if f.type === 'textarea'}
          <textarea {id} disabled rows="3" maxlength={effectiveMax(f) ?? undefined} class="rounded-card border border-line bg-surface-muted px-3 py-2 text-sm"></textarea>
        {:else if f.type === 'select'}
          <select {id} disabled class="h-9 rounded-card border border-line bg-surface-muted px-3 text-sm">
            <option>{m.au_select_placeholder()}</option>
            {#each f.options as o (o.value)}<option>{labelFor(o.label, locale, o.value)}</option>{/each}
          </select>
        {:else}
          <input {id} type={f.type === 'email' ? 'email' : 'text'} disabled maxlength={effectiveMax(f) ?? undefined} class="h-9 rounded-card border border-line bg-surface-muted px-3 text-sm" />
        {/if}
      </div>
    {/if}
  {/each}
  {#if turnstile}<p class="rounded-card border border-dashed border-line px-3 py-3 text-xs text-muted" data-testid="preview-turnstile">{m.au_turnstile_box()}</p>{/if}
  <button type="button" disabled class="h-9 self-start rounded-card bg-accent px-4 text-sm font-medium text-on-accent opacity-60">{submitLabel ?? m.au_submit_preview()}</button>
</form>
