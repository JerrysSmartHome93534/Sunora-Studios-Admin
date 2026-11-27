import { describe, expect, it } from 'vitest';
import { Autosaver, type AutosaveState } from './autosave.ts';
import { blockReady, duplicateAt, insertAt, move, newBlock, removeAt, withIds } from './blockops.ts';
import { conflictStep, type ConflictState } from './conflict.ts';
import { compareData } from './diff.ts';
import { buildPatch, patchForSend, saveableFields } from './payload.ts';
import { canonicalOk, descriptionMeter, lengthMeter, titleMeter } from './seo-rules.ts';
import type { ItemData } from './types.ts';

function fakeClock() {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let n = 0;
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++n;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimer: (id: unknown) => {
      const i = timers.findIndex((x) => x.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        t = next.at;
        next.fn();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      }
      t = end;
    },
  };
}

function rig(opts: { fail?: boolean } = {}) {
  const clock = fakeClock();
  const form = { text: 'a' };
  const sent: string[] = [];
  const states: AutosaveState[] = [];
  const saver = new Autosaver({
    payload: () => ({ ...form }),
    save: async (p) => {
      if (opts.fail) throw new Error('x');
      sent.push(p.text);
    },
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onState: (s) => states.push(s),
  });
  saver.reset();
  return { clock, form, sent, states, saver };
}

describe('autosave', () => {
  it('an unchanged payload sends nothing, even on flush', async () => {
    const r = rig();
    r.saver.changed();
    await r.saver.flush();
    await r.clock.advance(60_000);
    expect(r.sent).toEqual([]);
    expect(r.saver.dirty).toBe(false);
  });

  it('typing back to the saved text is not dirty', async () => {
    const r = rig();
    r.form.text = 'ab';
    r.saver.changed();
    r.form.text = 'a';
    r.saver.changed();
    await r.clock.advance(20_000);
    expect(r.sent).toEqual([]);
  });

  it('saves at most once every 10 s while typing, then the last value', async () => {
    const r = rig();
    for (let i = 0; i < 40; i++) {
      r.form.text = `a${i}`;
      r.saver.changed();
      await r.clock.advance(500); // a keystroke every half second for 20 s
    }
    await r.clock.advance(15_000);
    expect(r.sent.length).toBeGreaterThanOrEqual(1);
    expect(r.sent.length).toBeLessThanOrEqual(3);
    expect(r.sent.at(-1)).toBe('a39');
    expect(r.saver.state).toBe('saved');
  });

  it('two saves are never closer than the interval', async () => {
    const r = rig();
    const starts: number[] = [];
    const saver = new Autosaver({
      payload: () => ({ ...r.form }),
      save: async () => void starts.push(r.clock.now()),
      now: r.clock.now,
      setTimer: r.clock.setTimer,
      clearTimer: r.clock.clearTimer,
      debounceMs: 0,
    });
    saver.reset();
    for (let i = 0; i < 30; i++) {
      r.form.text = `x${i}`;
      saver.changed();
      await r.clock.advance(1_000);
    }
    await r.clock.advance(20_000);
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(10_000);
  });

  it('flush (blur, leave) saves at once when dirty', async () => {
    const r = rig();
    r.form.text = 'now';
    r.saver.changed();
    await r.saver.flush();
    expect(r.sent).toEqual(['now']);
  });

  it('a failed save shows error and is retried on the next change', async () => {
    const r = rig({ fail: true });
    r.form.text = 'b';
    await r.saver.flush();
    expect(r.saver.state).toBe('error');
    expect(r.saver.dirty).toBe(true);
  });

  it('pause stops saving until reset', async () => {
    const r = rig();
    r.saver.pause();
    r.form.text = 'mine';
    r.saver.changed();
    await r.saver.flush();
    await r.clock.advance(30_000);
    expect(r.sent).toEqual([]);
    expect(r.saver.state).toBe('paused');
    r.saver.reset();
    expect(r.saver.dirty).toBe(false);
  });
});

describe('conflict flow', () => {
  it('walks open -> diff -> keep -> done, and a failed keep reopens with the error', () => {
    let s: ConflictState = { phase: 'idle' };
    s = conflictStep(s, 'stale');
    expect(s.phase).toBe('open');
    s = conflictStep(s, 'diff');
    expect(s.phase).toBe('diff');
    s = conflictStep(s, 'back');
    s = conflictStep(s, 'keep');
    expect(s.phase).toBe('keeping');
    expect(conflictStep(s, { fail: 'path_taken' })).toEqual({ phase: 'open', error: 'path_taken' });
    expect(conflictStep(s, 'done').phase).toBe('idle');
    expect(conflictStep({ phase: 'open' }, 'reload').phase).toBe('idle');
    expect(conflictStep({ phase: 'idle' }, 'keep').phase).toBe('idle');
  });
});

describe('block list ops', () => {
  it('creates every block type with an id; incomplete reference blocks are not ready', () => {
    for (const t of ['rich_text', 'heading', 'image', 'gallery', 'quote', 'embed', 'button', 'columns', 'form', 'snippet', 'code', 'divider'] as const) expect(newBlock(t).id).toMatch(/^b/);
    expect(blockReady(newBlock('image'))).toBe(false);
    expect(blockReady(newBlock('divider'))).toBe(true);
    expect(blockReady({ ...newBlock('heading'), text: 'Hi' })).toBe(true);
  });
  it('insert, move, remove, duplicate', () => {
    const l = ['a', 'b', 'c'];
    expect(insertAt(l, 1, 'x')).toEqual(['a', 'x', 'b', 'c']);
    expect(insertAt(l, 99, 'x')).toEqual(['a', 'b', 'c', 'x']);
    expect(move(l, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(move(l, 0, -1)).toEqual(l);
    expect(removeAt(l, 1)).toEqual(['a', 'c']);
    const bl = withIds([{ type: 'heading', level: 2, text: 'T' }]);
    const d = duplicateAt(bl, 0);
    expect(d).toHaveLength(2);
    expect(d[1]!.id).not.toBe(d[0]!.id);
  });
});

describe('SEO length rules', () => {
  it('meters title and description against the shared limits', () => {
    expect(titleMeter('', 'Hello').state).toBe('ok');
    expect(titleMeter('x'.repeat(61), 'Hello').state).toBe('long');
    expect(descriptionMeter('', '').state).toBe('empty');
    expect(descriptionMeter('short', '').state).toBe('short');
    expect(descriptionMeter('x'.repeat(100), '').state).toBe('ok');
    expect(descriptionMeter('x'.repeat(161), '').state).toBe('long');
    expect(lengthMeter('x'.repeat(320), 1, 160).pct).toBe(100);
    expect(canonicalOk('')).toBe(true);
    expect(canonicalOk('http://a.example')).toBe(false);
    expect(canonicalOk('https://a.example/x')).toBe(true);
  });
});

describe('payload', () => {
  const form = (): ItemData => ({
    title: 'T',
    slug: 't',
    summary: '',
    fields: { intro: 'x', bogus: 1 },
    blocks: [
      { id: 'b1', type: 'rich_text', html: '<p onclick="x()">Hi<script>bad()</script></p>' },
      { id: 'b2', type: 'image', media_uuid: '' },
    ],
    seo_title: '',
    seo_description: '',
    canonical_url: '',
    share_media_uuid: '',
    is_noindex: false,
    is_featured: false,
    tag_uuids: [],
    author_uuids: [],
  });
  it('sanitizes rich text, drops incomplete blocks and unknown fields', () => {
    const p = buildPatch('page', form());
    expect(p.blocks).toEqual([{ id: 'b1', type: 'rich_text', html: '<p>Hi</p>' }]);
    expect(p.fields).toEqual({ intro: 'x' });
    expect(p.canonical_url).toBeNull();
    expect(p.share_media_uuid).toBeNull();
    expect(saveableFields('entry', { year: '', external_url: 'javascript:alert(1)' }, ['year', 'external_url'])).toEqual({ fields: { year: null }, invalid: ['external_url'] });
    // A field the collection does not pick is left out (not sent, so never refused).
    expect(saveableFields('entry', { venue: 'x', year: 2025 }, ['year'])).toEqual({ fields: { year: 2025 }, invalid: [] });
  });
  it('never sends a slug or title the API would refuse', () => {
    const p = buildPatch('page', { ...form(), slug: 'Bad Slug', title: ' ' });
    const s = patchForSend('page', p);
    expect('slug' in s).toBe(false);
    expect('title' in s).toBe(false);
  });
  it('compares data field by field', () => {
    const c = compareData({ title: 'A', fields: { intro: 'x' } }, { title: 'B', fields: { intro: 'x' } });
    expect(c.map((x) => x.field)).toEqual(['title']);
  });
});
