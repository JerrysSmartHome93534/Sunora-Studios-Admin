<script lang="ts">
  // Field-by-field changes (the API's compare/diff output): side by side, or inline with additions and removals marked.
  // Additions and removals carry a word and a sign, not colour alone.
  import { m } from '#lib/i18n.ts';
  import type { FieldChange } from './types.ts';

  let { changes: all, before, after }: { changes: FieldChange[]; before: string; after: string } = $props();
  // "Nothing" on both sides (never-published live columns are null, the draft has '' / [] / false) is not a change.
  const blank = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);
  const changes = $derived(all.filter((c) => !(blank(c.before) && blank(c.after))));
  let mode = $state<'side' | 'inline'>('side');
  const show = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v));
  const label = (f: string) => f.replace(/^fields\./, '').replaceAll('_', ' ');
</script>

<div data-testid="diff-view">
  <div class="mb-3 flex items-center gap-2" role="group" aria-label={m.ed_diff_mode()}>
    <button type="button" class="rounded-card border border-line px-2 py-1 text-sm aria-pressed:bg-surface-muted aria-pressed:font-semibold" aria-pressed={mode === 'side'} onclick={() => (mode = 'side')}>{m.ed_diff_side()}</button>
    <button type="button" class="rounded-card border border-line px-2 py-1 text-sm aria-pressed:bg-surface-muted aria-pressed:font-semibold" aria-pressed={mode === 'inline'} onclick={() => (mode = 'inline')}>{m.ed_diff_inline()}</button>
  </div>
  {#if !changes.length}
    <p class="text-sm text-muted">{m.ed_diff_none()}</p>
  {/if}
  <ul class="flex flex-col gap-3">
    {#each changes as c (c.field)}
      <li class="rounded-card border border-line p-3" data-diff-field={c.field}>
        <h4 class="mb-2 text-sm font-semibold text-strong capitalize">{label(c.field)}</h4>
        {#if mode === 'inline' && c.parts}
          <p class="text-sm whitespace-pre-wrap">
            {#each c.parts as p, i (i)}{#if p.added}<ins class="bg-ok-soft text-ok no-underline" title={m.ed_diff_added()}><span class="sr-only">{m.ed_diff_added()}: </span>+{p.value}</ins>{:else if p.removed}<del class="bg-danger-soft text-danger-text" title={m.ed_diff_removed()}><span class="sr-only">{m.ed_diff_removed()}: </span>−{p.value}</del>{:else}{p.value}{/if}{/each}
          </p>
        {:else}
          <div class="grid gap-2 md:grid-cols-2">
            <div><p class="text-xs font-semibold text-muted">{before}</p><p class="text-sm break-words whitespace-pre-wrap">{#if c.parts}{#each c.parts.filter((p) => !p.added) as p, i (i)}{#if p.removed}<del class="bg-danger-soft text-danger-text">{p.value}</del>{:else}{p.value}{/if}{/each}{:else}{show(c.before)}{/if}</p></div>
            <div><p class="text-xs font-semibold text-muted">{after}</p><p class="text-sm break-words whitespace-pre-wrap">{#if c.parts}{#each c.parts.filter((p) => !p.removed) as p, i (i)}{#if p.added}<ins class="bg-ok-soft text-ok no-underline">{p.value}</ins>{:else}{p.value}{/if}{/each}{:else}{show(c.after)}{/if}</p></div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</div>
