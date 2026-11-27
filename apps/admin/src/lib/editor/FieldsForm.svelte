<script lang="ts">
  // The kind's own fields (packages/core/src/kinds.ts), each with its help text under it. Dates and times show in
  // the browser's local time and are stored in UTC.
  import Input from '#lib/components/ui/Input.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import type { FieldSpec } from '@tpl/core/kinds';
  import { m } from '#lib/i18n.ts';
  import MediaPicker from './MediaPicker.svelte';
  import RichText from './RichText.svelte';
  import type { Refs } from './refs.svelte.ts';
  import { localInputToUtc, utcToLocalInput } from './time.ts';

  let { specs, fields = $bindable(), refs, invalid = [], onchange }: { specs: readonly FieldSpec[]; fields: Record<string, unknown>; refs: Refs; invalid?: string[]; onchange: () => void } = $props();
  const uid = $props.id();
  const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
</script>

{#each specs as f (f.code)}
  {@const id = `${uid}-${f.code}`}
  {@const hid = `${id}-help`}
  <div class="flex flex-col gap-1" data-field={f.code}>
    {#if f.type === 'boolean'}
      <label class="flex items-center gap-2 text-sm font-medium text-strong"><input type="checkbox" checked={fields[f.code] === true} onchange={(e) => ((fields[f.code] = e.currentTarget.checked), onchange())} aria-describedby={hid} /> {f.label}</label>
    {:else}
      <label class="text-sm font-medium text-strong" for={id}>{f.label}{f.required ? ' *' : ''}</label>
    {/if}
    <p class="text-xs text-muted" id={hid}>{f.help}{f.required ? ` ${m.ed_required_to_publish()}` : ''}</p>
    {#if f.type === 'text' || f.type === 'link'}
      <Input {id} value={str(fields[f.code])} oninput={(e) => (fields[f.code] = e.currentTarget.value)} maxlength={f.type === 'link' ? 2000 : (f.max ?? 300)} placeholder={f.type === 'link' ? 'https://' : ''} aria-describedby={hid} aria-invalid={invalid.includes(f.code)} />
    {:else if f.type === 'textarea'}
      <Textarea {id} value={str(fields[f.code])} oninput={(e) => (fields[f.code] = e.currentTarget.value)} maxlength={f.max ?? 5000} aria-describedby={hid} />
    {:else if f.type === 'richtext'}
      <RichText bind:html={() => str(fields[f.code]), (v) => (fields[f.code] = v)} label={f.label} {onchange} />
    {:else if f.type === 'number'}
      <Input {id} type="number" value={str(fields[f.code])} oninput={(e) => (fields[f.code] = e.currentTarget.value === '' ? null : Number(e.currentTarget.value))} aria-describedby={hid} />
    {:else if f.type === 'date'}
      <Input {id} type="date" value={str(fields[f.code])} oninput={(e) => (fields[f.code] = e.currentTarget.value)} aria-describedby={hid} />
    {:else if f.type === 'datetime'}
      <Input {id} type="datetime-local" value={utcToLocalInput(str(fields[f.code]))} oninput={(e) => (fields[f.code] = localInputToUtc(e.currentTarget.value))} aria-describedby={hid} />
    {:else if f.type === 'select'}
      <select {id} class="h-9 rounded-card border border-line bg-surface px-2 text-sm" value={str(fields[f.code])} onchange={(e) => ((fields[f.code] = e.currentTarget.value), onchange())} aria-describedby={hid}>
        <option value="">{m.ed_choose()}</option>
        {#each f.options ?? [] as o (o)}<option value={o}>{o}</option>{/each}
      </select>
    {:else if f.type === 'media'}
      <MediaPicker {refs} value={str(fields[f.code])} label={f.label} onpick={(u) => ((fields[f.code] = u), onchange())} />
    {/if}
    {#if invalid.includes(f.code)}<p class="text-xs text-danger-text" role="alert">{m.ed_field_invalid()}</p>{/if}
  </div>
{/each}
