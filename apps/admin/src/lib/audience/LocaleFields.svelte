<script lang="ts">
  import Input from '#lib/components/ui/Input.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import Field from '#lib/structure/Field.svelte';
  import { m } from '#lib/i18n.ts';

  /** One text box per content language, for text that is stored per language (alt text, captions, labels). */
  let {
    label,
    id,
    values = $bindable({}),
    locales,
    required = '',
    help,
    multiline = false,
    max = 1000,
    oninput,
  }: { label: string; id: string; values?: Record<string, string>; locales: string[]; required?: string; help?: string; multiline?: boolean; max?: number; oninput?: () => void } = $props();
</script>

<fieldset class="flex flex-col gap-2 rounded-card border border-line px-3 pt-1 pb-3" data-testid="locale-fields-{id}">
  <legend class="px-1 text-sm font-medium text-strong">{label}</legend>
  {#if help}<p class="text-xs text-muted">{help}</p>{/if}
  {#each locales as loc (loc)}
    <Field label="{label} ({loc.toUpperCase()}){required === loc ? ` ${m.au_required_mark()}` : ''}" id="{id}-{loc}">
      {#if multiline}
        <Textarea id="{id}-{loc}" rows={2} maxlength={max} value={values[loc] ?? ''} oninput={(e) => ((values = { ...values, [loc]: e.currentTarget.value }), oninput?.())} required={required === loc} data-testid="{id}-{loc}" />
      {:else}
        <Input id="{id}-{loc}" maxlength={max} value={values[loc] ?? ''} oninput={(e) => ((values = { ...values, [loc]: e.currentTarget.value }), oninput?.())} required={required === loc} data-testid="{id}-{loc}" />
      {/if}
    </Field>
  {/each}
</fieldset>
