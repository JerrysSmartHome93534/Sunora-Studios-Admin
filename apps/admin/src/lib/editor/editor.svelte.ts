// One item being edited: load, autosave (lib/editor/autosave.ts), conflict handling, publish/unpublish/schedule.
// The form is the editor's copy; after an autosave only the item's metadata is refreshed, never the form, so typing
// is never interrupted. A 409 stale_row_version pauses autosave and opens the conflict dialog.
import { StaleRowVersionError } from '../api.ts';
import { Autosaver, type AutosaveState } from './autosave.ts';
import { withIds } from './blockops.ts';
import { conflictStep, type ConflictEvent, type ConflictState } from './conflict.ts';
import { contentApi } from './content-api.ts';
import { errorText } from './errors.ts';
import { session } from '../stores/session.svelte.ts';
import { buildPatch, patchForSend, type Patch } from './payload.ts';
import type { ItemData, ItemView } from './types.ts';

export const AUTOSAVE_MS = 10_000;

const toForm = (d: ItemData): ItemData => {
  const f = $state.snapshot(d) as ItemData; // a plain deep copy, also of a $state proxy (structuredClone refuses those)
  f.blocks = withIds(f.blocks);
  f.canonical_url = f.canonical_url ?? '';
  f.share_media_uuid = f.share_media_uuid ?? '';
  return f;
};

export class ItemEditor {
  item = $state<ItemView | null>(null);
  form = $state<ItemData | null>(null);
  loadError = $state<string | null>(null);
  saveState = $state<AutosaveState>('saved');
  saveError = $state<string | null>(null);
  savedAt = $state<string | null>(null);
  conflict = $state<ConflictState>({ phase: 'idle' });
  theirs = $state<ItemView | null>(null);
  busy = $state(false);
  /** Bumped on every edit, so the preview can redraw. */
  rev = $state(0);
  readonly saver: Autosaver<Partial<Patch>>;

  constructor(readonly uuid: string) {
    this.saver = new Autosaver({
      payload: () => this.payload(),
      save: (p) => this.save(p),
      intervalMs: AUTOSAVE_MS,
      onState: (s) => (this.saveState = s),
    });
  }

  get kind(): string {
    return this.item?.kind ?? 'page';
  }

  /** Entries: their collection's extra field codes (from the session). */
  get extra(): string[] {
    return session.data?.collections?.find((c) => c.code === this.item?.collection)?.fields ?? [];
  }

  payload(): Partial<Patch> {
    if (!this.form) return {};
    return patchForSend(this.kind, buildPatch(this.kind, $state.snapshot(this.form) as ItemData, this.extra));
  }

  private adopt(item: ItemView): void {
    this.item = item;
    this.form = toForm(item.data);
    this.saver.reset();
    this.saveError = null;
  }

  async load(): Promise<void> {
    this.loadError = null;
    try {
      this.adopt(await contentApi.get(this.uuid));
    } catch (e) {
      this.loadError = errorText(e);
    }
  }

  /** Call after any change to the form. */
  edited(): void {
    this.rev++;
    this.saver.changed();
  }

  flush = (): Promise<void> => this.saver.flush();

  private async save(p: Partial<Patch>): Promise<void> {
    if (!this.item) return;
    try {
      const r = await contentApi.update(this.uuid, this.item.row_version, p);
      this.item = r.item;
      this.savedAt = new Date().toISOString();
      this.saveError = null;
    } catch (e) {
      if (e instanceof StaleRowVersionError) {
        this.saver.pause();
        this.step('stale');
        this.theirs = await contentApi.get(this.uuid).catch(() => null);
        return;
      }
      this.saveError = errorText(e);
      throw e;
    }
  }

  step(e: ConflictEvent): void {
    this.conflict = conflictStep(this.conflict, e);
  }

  /** Conflict: drop my edits, take what is saved now. */
  async reloadTheirs(): Promise<void> {
    const item = this.theirs ?? (await contentApi.get(this.uuid));
    this.adopt(item);
    this.theirs = null;
    this.step('reload');
  }

  /** Conflict: save my edits over the latest version. Theirs stays in Revisions, where Revert brings it back. */
  async keepMine(): Promise<void> {
    this.step('keep');
    try {
      const latest = await contentApi.get(this.uuid);
      const r = await contentApi.update(this.uuid, latest.row_version, this.payload());
      this.item = r.item;
      this.saver.reset();
      this.theirs = null;
      this.step('done');
    } catch (e) {
      this.step({ fail: errorText(e) });
    }
  }

  /** Run an action that returns the new item; the form is kept (unsaved edits were flushed first). */
  async act(fn: (rowVersion: number) => Promise<ItemView>, { adopt = false } = {}): Promise<string | null> {
    if (!this.item) return null;
    this.busy = true;
    try {
      await this.saver.flush();
      if (this.conflict.phase !== 'idle') return errorText(new StaleRowVersionError());
      const item = await fn(this.item.row_version);
      if (adopt) this.adopt(item);
      else this.item = item;
      return null;
    } catch (e) {
      if (e instanceof StaleRowVersionError) {
        this.saver.pause();
        this.step('stale');
        this.theirs = await contentApi.get(this.uuid).catch(() => null);
      }
      return errorText(e);
    } finally {
      this.busy = false;
    }
  }

  publish = (acknowledged = false) => this.act((v) => contentApi.publish(this.uuid, v, acknowledged));
  unpublish = () => this.act((v) => contentApi.unpublish(this.uuid, v));
  schedule = (publish_at: string | null, unpublish_at: string | null, acknowledged = false) => this.act((v) => contentApi.schedule(this.uuid, { row_version: v, publish_at, unpublish_at, ...(publish_at ? { acknowledged_diff: acknowledged } : {}) }));
  revert = (version: number) => this.act(async (v) => (await contentApi.revert(this.uuid, version, v)).item, { adopt: true });
  trash = () => this.act(async (v) => (await contentApi.trash(this.uuid, v)).item);
}
