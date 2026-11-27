import { describe, expect, it } from 'vitest';
import { CLAUDE, setup } from './harness.ts';

describe('trash and restore', () => {
  it('refuses to trash an item with live children; a leaf can go; the list shows it', async () => {
    const t = await setup();
    const p = await t.create('page', 'Parent');
    const k = await t.create('page', 'Kid', { parent_uuid: p.uuid });
    const no = await t.call('POST', `/api/content/${p.uuid}/trash`, { row_version: 1 });
    expect(no.status).toBe(409);
    expect(no.body.error).toBe('has_children');
    expect(t.count('content_item', 'deleted_at_utc IS NOT NULL')).toBe(0);
    const yes = await t.call('POST', `/api/content/${k.uuid}/trash`, { row_version: 1 });
    expect(yes.body.item.deleted_at).not.toBeNull();
    expect(t.one("SELECT action_code FROM content_item_log ORDER BY content_item_log_key DESC LIMIT 1")).toEqual({ action_code: 'trash' });
    const list = await t.call('GET', '/api/content/trash?site=main');
    expect(list.body.items).toMatchObject([{ uuid: k.uuid, title: 'Kid' }]);
    expect((await t.call('GET', '/api/content?site=main')).body.items.map((i: { uuid: string }) => i.uuid)).toEqual([p.uuid]);
    expect((await t.call('POST', `/api/content/${k.uuid}/trash`, { row_version: 2 })).body.error).toBe('already_trashed');
    // now the parent can go
    expect((await t.call('POST', `/api/content/${p.uuid}/trash`, { row_version: 1 })).status).toBe(200);
  });

  it('a trashed published page goes offline (unpublished, no search row) and queues a purge', async () => {
    const t = await setup();
    const it = await t.create('page', 'Live');
    await t.publish(it);
    const live = await t.get(it.uuid);
    const r = await t.call('POST', `/api/content/${it.uuid}/trash`, { row_version: live.row_version });
    expect(r.body.item.status).toBe('unpublished');
    expect(t.count('search_index')).toBe(0);
    expect(JSON.parse(t.one<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key DESC LIMIT 1').cache_tags_json)).toContain(`item:${it.uuid}`);
    // edits to a trashed item are refused
    expect((await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: r.body.item.row_version, data: { summary: 'x' } })).body.error).toBe('in_trash');
  });

  it('restore brings the item back at its path, or 409 path_taken when someone took it', async () => {
    const t = await setup();
    const a = await t.create('page', 'Spot');
    await t.call('POST', `/api/content/${a.uuid}/trash`, { row_version: 1 });
    const r = await t.call('POST', `/api/content/${a.uuid}/restore`, { row_version: 2 });
    expect(r.body.item).toMatchObject({ path: '/spot/', deleted_at: null, status: 'draft' });
    expect(t.one("SELECT action_code FROM content_item_log ORDER BY content_item_log_key DESC LIMIT 1")).toEqual({ action_code: 'restore' });
    await t.call('POST', `/api/content/${a.uuid}/trash`, { row_version: 3 });
    await t.create('page', 'Spot');
    const taken = await t.call('POST', `/api/content/${a.uuid}/restore`, { row_version: 4 });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe('path_taken');
    expect(t.one('SELECT deleted_at_utc IS NOT NULL AS gone FROM content_item WHERE content_item_uuid = ?', a.uuid)).toEqual({ gone: 1 });
    expect((await t.call('POST', `/api/content/${a.uuid}/restore`, { row_version: 1 })).body.error).toBe('stale_row_version');
  });

  it('restoring under a trashed parent is refused', async () => {
    const t = await setup();
    const p = await t.create('page', 'P');
    const k = await t.create('page', 'K', { parent_uuid: p.uuid });
    await t.call('POST', `/api/content/${k.uuid}/trash`, { row_version: 1 });
    await t.call('POST', `/api/content/${p.uuid}/trash`, { row_version: 1 });
    const r = await t.call('POST', `/api/content/${k.uuid}/restore`, { row_version: 2 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('parent_in_trash');
  });

  it('Claude cannot trash or restore', async () => {
    const t = await setup();
    const a = await t.create('page', 'Keep');
    expect((await t.call('POST', `/api/content/${a.uuid}/trash`, { row_version: 1 }, CLAUDE)).status).toBe(403);
    expect((await t.call('POST', '/api/content/bulk', { action: 'trash', items: [{ uuid: a.uuid, row_version: 1 }] }, CLAUDE)).status).toBe(403);
    expect(t.count('content_item', 'deleted_at_utc IS NOT NULL')).toBe(0);
  });
});
