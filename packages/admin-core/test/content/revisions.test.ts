import { describe, expect, it } from 'vitest';
import { compareData, blockLines } from '../../src/modules/content/revisions.ts';
import { body, setup } from './harness.ts';

describe('revisions', () => {
  it('lists every save, newest first, and returns one snapshot', async () => {
    const t = await setup();
    const it = await t.create('page', 'Rev', { data: { summary: 'one' } });
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { summary: 'two' } });
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 2, data: { summary: 'three' } });
    const list = await t.call('GET', `/api/content/${it.uuid}/revisions`);
    expect(list.body.revisions.map((r: { version: number; action: string }) => [r.version, r.action])).toEqual([[3, 'update'], [2, 'update'], [1, 'insert']]);
    const one = await t.call('GET', `/api/content/${it.uuid}/revisions/2`);
    expect(one.body.revision.snapshot).toMatchObject({ summary: 'two', kind: 'page' });
    expect((await t.call('GET', `/api/content/${it.uuid}/revisions/99`)).status).toBe(404);
    const p1 = await t.call('GET', `/api/content/${it.uuid}/revisions?limit=2`);
    expect(p1.body.revisions).toHaveLength(2);
    expect((await t.call('GET', `/api/content/${it.uuid}/revisions?limit=2&cursor=${p1.body.next_cursor}`)).body.revisions).toHaveLength(1);
  });

  it('compares two revisions field by field with a text diff', async () => {
    const t = await setup();
    const it = await t.create('page', 'Compare', { data: { summary: 'the quick brown fox', blocks: body('hello world') } });
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { summary: 'the slow brown fox', blocks: [...body('hello world'), { type: 'divider' }], fields: { intro: 'Hi' } } });
    const r = await t.call('GET', `/api/content/${it.uuid}/revisions/compare?a=1&b=2`);
    const by = Object.fromEntries(r.body.changes.map((c: { field: string }) => [c.field, c]));
    expect(Object.keys(by).sort()).toEqual(['blocks', 'fields.intro', 'summary']);
    expect(by.summary.parts).toEqual([{ value: 'the ' }, { removed: true, value: 'quick' }, { added: true, value: 'slow' }, { value: ' brown fox' }]);
    expect(by.blocks.parts.some((p: { added?: boolean; value: string }) => p.added && p.value.includes('[divider]'))).toBe(true);
    expect(by['fields.intro']).toMatchObject({ type: 'text', before: null, after: 'Hi' });
    expect((await t.call('GET', `/api/content/${it.uuid}/revisions/compare?a=1`)).status).toBe(422);
    expect((await t.call('GET', `/api/content/${it.uuid}/revisions/compare?a=1&b=77`)).status).toBe(404);
  });

  it('compareData ignores identical data and key order', () => {
    expect(compareData({ fields: { a: 1, b: 2 }, title: 'x' }, { title: 'x', fields: { b: 2, a: 1 } })).toEqual([]);
    expect(blockLines([{ type: 'divider' }])).toBe('[divider]');
  });

  it('revert makes a new draft from an old revision; history is never rewritten', async () => {
    const t = await setup();
    const it = await t.create('page', 'Revert', { data: { summary: 'first' } });
    await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: 1, data: { summary: 'second' } });
    const r = await t.call('POST', `/api/content/${it.uuid}/revisions/1/revert`, { row_version: 2 });
    expect(r.body).toMatchObject({ changed: true, reverted_from: 1 });
    expect(r.body.item.data.summary).toBe('first');
    expect(r.body.item.row_version).toBe(3);
    expect(t.count('content_item_log')).toBe(3);
    expect(t.count('audit_log', "action_code = 'content.revert'")).toBe(1);
    expect((await t.call('POST', `/api/content/${it.uuid}/revisions/3/revert`, { row_version: 3 })).body.changed).toBe(false);
    expect((await t.call('POST', `/api/content/${it.uuid}/revisions/1/revert`, { row_version: 1 })).body.error).toBe('stale_row_version');
  });

  it('reverting a published page leaves it live and puts the old text in the pending draft', async () => {
    const t = await setup();
    const it = await t.create('page', 'Live revert', { data: { summary: 'v1' } });
    await t.publish(it);
    const a = await t.get(it.uuid);
    const b = (await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: a.row_version, data: { summary: 'v2' } })).body.item;
    await t.publish(b);
    const live = await t.get(it.uuid);
    expect(live.live.summary).toBe('v2');
    const r = await t.call('POST', `/api/content/${it.uuid}/revisions/1/revert`, { row_version: live.row_version });
    expect(r.body.item).toMatchObject({ status: 'published', has_pending_draft: true });
    expect(r.body.item.live.summary).toBe('v2');
    expect(r.body.item.data.summary).toBe('v1');
  });
});
