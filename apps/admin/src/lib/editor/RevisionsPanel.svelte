<script lang="ts">
  // Revisions: every save is one. Pick any two to compare (field and text diff from the API); revert makes a new
  // draft from an old version (history is never rewritten).
  import Button from '#lib/components/ui/Button.svelte';
  import { getLocale, m } from '#lib/i18n.ts';
  import { contentApi } from './content-api.ts';
  import DiffView from './DiffView.svelte';
  import { errorText } from './errors.ts';
  import type { FieldChange, Revision } from './types.ts';

  let { uuid, rowVersion, onrevert }: { uuid: string; rowVersion: number; onrevert: (version: number) => Promise<string | null> } = $props();
  let list = $state<Revision[]>([]);
  let error = $state('');
  let a = $state<number | null>(null);
  let b = $state<number | null>(null);
  let changes = $state<FieldChange[] | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    try {
      list = (await contentApi.revisions(uuid)).revisions;
      error = '';
    } catch (e) {
      error = errorText(e);
    }
  }
  $effect(() => {
    void rowVersion;
    void load();
  });
  async function compare(): Promise<void> {
    if (a === null || b === null) return;
    busy = true;
    try {
      changes = (await contentApi.compare(uuid, Math.min(a, b), Math.max(a, b))).changes;
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
  async function revert(v: number): Promise<void> {
    busy = true;
    const err = await onrevert(v);
    busy = false;
    error = err ?? '';
    changes = null;
  }
  const when = (iso: string) => new Date(iso).toLocaleString(getLocale());
</script>

<div class="flex flex-col gap-3" data-testid="revisions-panel">
  <p class="text-sm text-muted">{m.ed_rev_intro()}</p>
  {#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
  <div class="relative overflow-x-auto rounded-card border border-line">
    <table class="w-full text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left">
      <caption class="sr-only">{m.ed_rev_caption()}</caption>
      <thead><tr><th>{m.ed_rev_a()}</th><th>{m.ed_rev_b()}</th><th>{m.ed_rev_version()}</th><th>{m.ed_rev_what()}</th><th>{m.ed_rev_who()}</th><th>{m.ed_rev_when()}</th><th><span class="sr-only">{m.ed_rev_actions()}</span></th></tr></thead>
      <tbody>
        {#each list as r (r.version)}
          <tr data-revision={r.version}>
            <td><input type="radio" name="rev-a" value={r.version} bind:group={a} aria-label={m.ed_rev_pick_a({ v: r.version })} /></td>
            <td><input type="radio" name="rev-b" value={r.version} bind:group={b} aria-label={m.ed_rev_pick_b({ v: r.version })} /></td>
            <td>{r.version}</td>
            <td>{r.action} · {r.status}</td>
            <td class="break-all">{r.modified_by}</td>
            <td>{when(r.at)}</td>
            <td>{#if r.version !== rowVersion}<Button variant="outline" size="sm" disabled={busy} onclick={() => revert(r.version)}>{m.ed_rev_revert()}<span class="sr-only"> {r.version}</span></Button>{:else}<span class="text-xs text-muted">{m.ed_rev_current()}</span>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div><Button variant="outline" disabled={a === null || b === null || a === b || busy} onclick={compare} data-testid="rev-compare">{m.ed_rev_compare()}</Button></div>
  {#if changes}<DiffView {changes} before={m.ed_rev_version_n({ v: Math.min(a ?? 0, b ?? 0) })} after={m.ed_rev_version_n({ v: Math.max(a ?? 0, b ?? 0) })} />{/if}
</div>
