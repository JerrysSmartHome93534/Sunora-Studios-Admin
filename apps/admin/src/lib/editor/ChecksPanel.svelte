<script lang="ts">
  // Pre-publish checks: the API's checks (required fields, title/description length, alt text, empty buttons), plus
  // empty links in rich text found here, plus axe-core over the preview document. All are warnings here: nothing is blocked
  // by this panel (the API itself still refuses errors such as a missing title).
  import Button from '#lib/components/ui/Button.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import { walkBlocks } from '@tpl/core/blocks';
  import { t, m } from '#lib/i18n.ts';
  import type { AxeFinding } from './axe.ts';
  import type { Check, ItemData } from './types.ts';
  import type { Refs } from './refs.svelte.ts';

  let { checks, form, refs, frameDoc }: { checks: Check[]; form: ItemData; refs: Refs; frameDoc: () => Document | null } = $props();
  let axe = $state<AxeFinding[] | null>(null);
  let running = $state(false);
  let axeError = $state('');

  const local = $derived.by(() => {
    const out: { code: string; detail: string }[] = [];
    walkBlocks(form.blocks, (b) => {
      if (b.type === 'rich_text') for (const a of b.html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) if (!/href="[^"]+"/i.test(a[0]) || !a[1]!.replace(/<[^>]*>/g, '').trim()) out.push({ code: 'link_empty', detail: a[0].slice(0, 60) });
      if (b.type === 'image' && b.media_uuid && !b.alt && !refs.mediaAlt(b.media_uuid)) out.push({ code: 'image_alt_missing', detail: refs.mediaName(b.media_uuid) });
    });
    return out;
  });
  const label = (code: string) => {
    const s = t(`ed_chk_${code}`);
    return s === `ed_chk_${code}` ? code : s;
  };

  async function run(): Promise<void> {
    const doc = frameDoc();
    if (!doc) {
      axeError = m.ed_chk_no_preview();
      return;
    }
    running = true;
    axeError = '';
    try {
      axe = await (await import('./axe.ts')).runAxe(doc);
    } catch (e) {
      axeError = e instanceof Error ? e.message : String(e);
    } finally {
      running = false;
    }
  }
</script>

<div class="flex flex-col gap-4" data-testid="checks-panel">
  <p class="text-sm text-muted">{m.ed_chk_intro()}</p>
  <section>
    <h3 class="mb-2 text-sm font-semibold text-strong">{m.ed_chk_content()}</h3>
    {#if !checks.length && !local.length}<p class="text-sm text-ok">{m.ed_chk_all_good()}</p>{/if}
    <ul class="flex flex-col gap-1">
      {#each checks as c, i (c.code + i)}
        <li class="flex items-start gap-2 text-sm"><Badge tone={c.level === 'error' ? 'danger' : 'warn'}>{c.level === 'error' ? m.ed_chk_error() : m.ed_chk_warning()}</Badge><span>{label(c.code)}{c.field && !/^[0-9a-f-]{36}$/.test(c.field) ? ` (${c.field})` : ''}</span></li>
      {/each}
      {#each local as c, i (c.code + i)}
        <li class="flex items-start gap-2 text-sm"><Badge tone="warn">{m.ed_chk_warning()}</Badge><span>{label(c.code)}: {c.detail}</span></li>
      {/each}
    </ul>
  </section>
  <section>
    <div class="mb-2 flex items-center gap-2">
      <h3 class="flex-1 text-sm font-semibold text-strong">{m.ed_chk_a11y()}</h3>
      <Button variant="outline" size="sm" onclick={run} disabled={running} data-testid="run-axe">{running ? m.ed_chk_running() : m.ed_chk_run()}</Button>
    </div>
    {#if axeError}<p class="text-sm text-danger-text" role="alert">{axeError}</p>{/if}
    {#if axe}
      {#if !axe.length}<p class="text-sm text-ok" data-testid="axe-result">{m.ed_chk_axe_clean()}</p>{:else}
        <ul class="flex flex-col gap-1" data-testid="axe-result">
          {#each axe as v (v.id)}<li class="flex items-start gap-2 text-sm"><Badge tone={v.impact === 'critical' || v.impact === 'serious' ? 'danger' : 'warn'}>{v.impact}</Badge><span>{v.help} ({m.ed_chk_nodes({ n: v.nodes })})</span></li>{/each}
        </ul>
      {/if}
    {/if}
  </section>
</div>
