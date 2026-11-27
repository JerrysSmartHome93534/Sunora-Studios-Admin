<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import MenuIcon from '@lucide/svelte/icons/menu';
  import Plus from '@lucide/svelte/icons/plus';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import ContentPicker from '#lib/structure/ContentPicker.svelte';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import MenuTree from '#lib/structure/MenuTree.svelte';
  import { buildTree, canIndent, fitsDepth, flattenTree, indent, MAX_MENU_DEPTH, moveSibling, outdent, type MenuAction, type MenuNode } from '#lib/structure/menutree.ts';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import type { Menu, SearchHit } from '#lib/structure/types.ts';

  let menus = $state<Menu[]>([]);
  let selected = $state('');
  let tree = $state<MenuNode[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let menuKinds = $state<string[]>(['home', 'page', 'portfolio_piece', 'event']);
  let busy = $state(false);

  const current = $derived(menus.find((x) => x.uuid === selected) ?? null);
  const menuName = (x: Menu): string => (x.display || x.menu_code);

  async function load(keep = true): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await api.get<{ menus: Menu[] }>('/api/menus', { site: scope.site, locale: scope.locale });
      menus = r.menus;
      if (!keep || !menus.some((x) => x.uuid === selected)) selected = menus.find((x) => x.menu_code === 'header')?.uuid ?? menus[0]?.uuid ?? '';
      tree = buildTree(menus.find((x) => x.uuid === selected)?.items ?? []);
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  onMount(() => {
    void api.get<{ kinds: { code: string; menu: boolean }[] }>('/api/kinds').then((r) => (menuKinds = r.kinds.filter((k) => k.menu).map((k) => k.code))).catch(() => {});
  });
  let key = $state('');
  $effect(() => {
    const k = scope.key;
    untrack(() => {
      if (scope.ready && k !== key) {
        key = k;
        void load(false);
      }
    });
  });
  const select = (uuid: string): void => {
    selected = uuid;
    tree = buildTree(menus.find((x) => x.uuid === uuid)?.items ?? []);
  };

  // --- reorder: every drag or arrow button ends in one POST of the whole new order
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleSave = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void saveOrder(), 40);
  };
  async function saveOrder(): Promise<void> {
    if (!current) return;
    if (!fitsDepth(tree)) {
      toasts.push(m.sx_err_menu_too_deep(), 'error');
      await load();
      return;
    }
    const order = flattenTree(tree);
    const same = JSON.stringify(order) === JSON.stringify(flattenTree(buildTree(current.items)));
    if (same) return;
    busy = true;
    try {
      await api.post(`/api/menus/${current.uuid}/items/reorder`, { order });
      toasts.push(m.sx_menu_reordered(), 'success');
    } catch (e) {
      report(e);
    } finally {
      busy = false;
      await load();
    }
  }
  function act(id: string, a: MenuAction): void {
    tree = a === 'up' ? moveSibling(tree, id, -1) : a === 'down' ? moveSibling(tree, id, 1) : a === 'in' ? indent(tree, id) : outdent(tree, id);
    scheduleSave();
  }

  // --- add item
  let addMode = $state<'content' | 'external'>('content');
  let addLabel = $state('');
  let addUrl = $state('');
  let addTab = $state(false);
  let addTarget = $state<SearchHit | null>(null);
  async function addItem(): Promise<void> {
    if (!current) return;
    const body: Record<string, unknown> = { label: addLabel.trim(), is_new_tab: addTab };
    if (addMode === 'content') {
      if (!addTarget) return;
      body.content_uuid = addTarget.uuid;
      if (!addLabel.trim()) body.label = addTarget.title;
    } else body.external_url = addUrl.trim();
    busy = true;
    try {
      await api.post(`/api/menus/${current.uuid}/items`, body);
      addLabel = addUrl = '';
      addTarget = null;
      addTab = false;
      toasts.push(m.sx_menu_item_added(), 'success');
      await load();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  const urlOk = (u: string): boolean => /^(https:\/\/[^\s]+|mailto:[^\s]+)$/.test(u.trim());

  // --- edit / delete item
  let editNode = $state<MenuNode | null>(null);
  let editOpen = $state(false);
  let eLabel = $state('');
  let eUrl = $state('');
  let eTab = $state(false);
  let eTarget = $state<SearchHit | null>(null);
  function openEdit(n: MenuNode): void {
    editNode = n;
    eLabel = n.item.label;
    eUrl = n.item.external_url ?? '';
    eTab = n.item.is_new_tab;
    eTarget = null;
    editOpen = true;
  }
  async function saveEdit(): Promise<void> {
    if (!current || !editNode) return;
    const body: Record<string, unknown> = { row_version: editNode.item.row_version, label: eLabel.trim(), is_new_tab: eTab };
    if (editNode.item.external_url !== null && eUrl.trim() !== editNode.item.external_url) body.external_url = eUrl.trim();
    if (eTarget) body.content_uuid = eTarget.uuid;
    busy = true;
    try {
      await api.patch(`/api/menus/${current.uuid}/items/${editNode.id}`, body);
      editOpen = false;
      toasts.push(m.sx_saved(), 'success');
      await load();
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }
  let delNode = $state<MenuNode | null>(null);
  let delOpen = $state(false);
  async function removeItem(): Promise<void> {
    if (!current || !delNode) return;
    busy = true;
    try {
      await api.delete(`/api/menus/${current.uuid}/items/${delNode.id}?row_version=${delNode.item.row_version}`);
      delOpen = false;
      toasts.push(m.sx_deleted(), 'success');
      await load();
    } catch (e) {
      report(e);
      delOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }

  // --- menus: create, delete
  let newOpen = $state(false);
  let nCode = $state('');
  let nDisplay = $state('');
  const codeOk = $derived(/^[a-z0-9_]{1,40}$/.test(nCode));
  async function createMenu(): Promise<void> {
    if (!codeOk) return;
    busy = true;
    try {
      const r = await api.post<{ menu: Menu }>('/api/menus', { site: scope.site, locale: scope.locale, menu_code: nCode, display: nDisplay.trim() });
      newOpen = false;
      nCode = nDisplay = '';
      selected = r.menu.uuid;
      await load();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  let delMenuOpen = $state(false);
  async function removeMenu(): Promise<void> {
    if (!current) return;
    busy = true;
    try {
      await api.delete(`/api/menus/${current.uuid}?row_version=${current.row_version}`);
      delMenuOpen = false;
      toasts.push(m.sx_deleted(), 'success');
      await load(false);
    } catch (e) {
      report(e);
      delMenuOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }
</script>

<PageHead title={t('sec_menus')} lede={t('help_menus')}>
  {#snippet actions()}<Button variant="outline" onclick={() => (newOpen = true)} data-testid="new-menu"><Plus class="size-4" aria-hidden="true" />{m.sx_menu_new()}</Button>{/snippet}
</PageHead>
<HelpNote id="menus">
  <p>{m.sx_menu_help_1({ depth: MAX_MENU_DEPTH })}</p>
  <p>{m.sx_menu_help_2()}</p>
</HelpNote>
<ScopeNote />

{#if error && !menus.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !menus.length}
  <div class="h-48 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else if !menus.length}
  <Empty icon={MenuIcon} title={m.sx_menu_empty()} hint={m.sx_menu_empty_hint()} />
{:else}
  <div class="mb-3 flex flex-wrap gap-1" role="tablist" aria-label={t('sec_menus')}>
    {#each menus as x (x.uuid)}
      <Button variant={x.uuid === selected ? 'default' : 'outline'} size="sm" role="tab" aria-selected={x.uuid === selected} onclick={() => select(x.uuid)} data-testid="menu-tab-{x.menu_code}">{menuName(x)}</Button>
    {/each}
  </div>

  {#if current}
    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="flex flex-col gap-2" data-testid="menu-tree" aria-busy={busy}>
        {#if !tree.length}
          <p class="rounded-card border border-dashed border-line bg-surface px-4 py-8 text-center text-muted">{m.sx_menu_no_items()}</p>
        {:else}
          <MenuTree bind:nodes={tree} onchange={scheduleSave} onaction={act} onedit={openEdit} ondelete={(n) => ((delNode = n), (delOpen = true))} canIn={(id) => canIndent(tree, id)} />
        {/if}
        <div class="mt-2"><Button variant="ghost" size="sm" onclick={() => (delMenuOpen = true)}>{m.sx_menu_delete()}</Button></div>
      </div>

      <Card class="flex h-fit flex-col gap-3" data-testid="add-item">
        <h2 class="text-base font-semibold text-strong">{m.sx_menu_add()}</h2>
        <div class="flex gap-1" role="group" aria-label={m.sx_menu_add()}>
          <Button variant={addMode === 'content' ? 'default' : 'outline'} size="sm" aria-pressed={addMode === 'content'} onclick={() => (addMode = 'content')} data-testid="mode-content">{m.sx_menu_mode_page()}</Button>
          <Button variant={addMode === 'external' ? 'default' : 'outline'} size="sm" aria-pressed={addMode === 'external'} onclick={() => (addMode = 'external')} data-testid="mode-external">{m.sx_menu_mode_url()}</Button>
        </div>
        {#if addMode === 'content'}
          {#if addTarget}
            <p class="text-sm text-fg" data-testid="picked">{m.sx_menu_picked({ title: addTarget.title })} <button type="button" class="text-accent underline" onclick={() => (addTarget = null)}>{m.sx_media_remove()}</button></p>
          {:else}
            <ContentPicker site={scope.site} locale={scope.locale} kinds={menuKinds} onpick={(h) => (addTarget = h)} />
          {/if}
        {:else}
          <Field label={m.sx_menu_url()} id="add-url" help={m.sx_menu_url_help()} error={addUrl && !urlOk(addUrl) ? m.sx_menu_url_bad() : null}>
            <Input id="add-url" bind:value={addUrl} placeholder="https://" data-testid="add-url" />
          </Field>
        {/if}
        <Field label={m.sx_menu_label()} id="add-label" help={addMode === 'content' ? m.sx_menu_label_help() : undefined}><Input id="add-label" bind:value={addLabel} maxlength={200} data-testid="add-label" /></Field>
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={addTab} />{m.sx_menu_new_tab()}</label>
        <Button disabled={busy || (addMode === 'content' ? !addTarget : !urlOk(addUrl) || !addLabel.trim())} onclick={addItem} data-testid="add-item-btn">{m.sx_menu_add_btn()}</Button>
      </Card>
    </div>
  {/if}
{/if}

<Dialog bind:open={newOpen} title={m.sx_menu_new()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void createMenu();
    }}
  >
    <Field label={m.sx_menu_code()} id="nm-code" help={m.sx_menu_code_help()} error={nCode && !codeOk ? m.sx_menu_code_bad() : null}><Input id="nm-code" bind:value={nCode} /></Field>
    <Field label={m.sx_menu_display()} id="nm-display"><Input id="nm-display" bind:value={nDisplay} maxlength={100} /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (newOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !codeOk}>{m.sx_create()}</Button>
    </div>
  </form>
</Dialog>

<Dialog bind:open={editOpen} title={m.sx_menu_edit()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveEdit();
    }}
  >
    <Field label={m.sx_menu_label()} id="e-label"><Input id="e-label" bind:value={eLabel} maxlength={200} /></Field>
    {#if editNode && editNode.item.external_url !== null}
      <Field label={m.sx_menu_url()} id="e-url" error={eUrl && !urlOk(eUrl) ? m.sx_menu_url_bad() : null}><Input id="e-url" bind:value={eUrl} /></Field>
    {:else}
      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium text-strong">{m.sx_menu_target()}</span>
        <p class="text-sm text-muted">{eTarget ? eTarget.title : (editNode?.item.content_title ?? '')}</p>
        <ContentPicker site={scope.site} locale={scope.locale} kinds={menuKinds} onpick={(h) => (eTarget = h)} />
      </div>
    {/if}
    <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={eTab} />{m.sx_menu_new_tab()}</label>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (editOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || (editNode?.item.external_url !== null && !urlOk(eUrl))}>{m.sx_save()}</Button>
    </div>
  </form>
</Dialog>

<ConfirmDialog bind:open={delOpen} title={m.sx_menu_delete_item_title()} confirmLabel={m.sx_delete()} danger {busy} onconfirm={removeItem}><p>{m.sx_menu_delete_item_body({ name: delNode?.item.label ?? '' })}</p></ConfirmDialog>
<ConfirmDialog bind:open={delMenuOpen} title={m.sx_menu_delete()} confirmLabel={m.sx_delete()} danger {busy} onconfirm={removeMenu}><p>{m.sx_menu_delete_body({ name: current ? menuName(current) : '' })}</p></ConfirmDialog>
