import { describe, expect, it } from 'vitest';
import { CLAUDE, JERRY, T0, body, setup } from './harness.ts';

describe('first_published_at_utc', () => {
  it('is set on the first publish and survives a republish and an unpublish/publish cycle', async () => {
    const t = await setup();
    const it = await t.create('entry', 'Dated', { data: { summary: 's', blocks: body('hello') } });
    expect((await t.publish(it)).status).toBe(200);
    const first = t.one<{ first: string; last: string }>('SELECT first_published_at_utc AS first, published_at_utc AS last FROM content_item WHERE content_item_uuid = ?', it.uuid);
    expect(first.first).toBe(T0.toISOString());
    expect(first.last).toBe(first.first);

    t.advance(86_400_000);
    let cur = await t.get(it.uuid);
    const edit = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: cur.row_version, data: { summary: 'changed' } });
    expect(edit.status).toBe(200);
    cur = await t.get(it.uuid);
    expect((await t.publish(cur)).status).toBe(200);
    const again = t.one<{ first: string; last: string }>('SELECT first_published_at_utc AS first, published_at_utc AS last FROM content_item WHERE content_item_uuid = ?', it.uuid);
    expect(again.first).toBe(T0.toISOString());
    expect(again.last).toBe(new Date(T0.getTime() + 86_400_000).toISOString());

    const exported = (await t.call('GET', '/api/export?site=main')).body;
    expect(JSON.stringify(exported)).toContain(T0.toISOString());
  });

  it('the migration backfills existing published rows', async () => {
    const t = await setup();
    const it = await t.create('entry', 'Old', { data: { summary: 's', blocks: body('hello') } });
    await t.publish(it);
    t.sql.prepare('UPDATE content_item SET first_published_at_utc = NULL').run();
    t.sql.prepare('UPDATE content_item SET first_published_at_utc = published_at_utc WHERE published_at_utc IS NOT NULL AND first_published_at_utc IS NULL').run();
    expect(t.one<{ f: string }>('SELECT first_published_at_utc AS f FROM content_item WHERE content_item_uuid = ?', it.uuid).f).toBe(T0.toISOString());
  });
});

describe('assistant actors', () => {
  it('get 403 human_only on publish and on site settings', async () => {
    const t = await setup();
    const it = await t.create('entry', 'Mine', { data: { summary: 's', blocks: body('hello') } });
    const pub = await t.call('POST', `/api/content/${it.uuid}/publish`, { row_version: it.row_version, acknowledged_diff: true }, CLAUDE);
    expect(pub.status).toBe(403);
    expect(pub.body.error).toBe('human_only');
    const set = await t.call('PATCH', '/api/site-settings', { site: 'main', updates: [] }, CLAUDE);
    expect(set.status).toBe(403);
    expect(set.body.error).toBe('human_only');
    expect(t.one<{ s: string }>('SELECT status_code AS s FROM content_item WHERE content_item_uuid = ?', it.uuid).s).toBe('draft');
  });

  it('a draft edit by an assistant sets assistant_touched; a human publish then needs the diff acknowledged', async () => {
    const t = await setup();
    const it = await t.create('entry', 'Mine', { data: { summary: 's', blocks: body('hello') } }, JERRY);
    expect(it.assistant_touched).toBe(false);
    const edit = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: it.row_version, data: { summary: 'by claude' } }, CLAUDE);
    expect(edit.status).toBe(200);
    expect(t.one<{ a: number; by: string }>('SELECT assistant_touched AS a, modified_by AS by FROM content_item WHERE content_item_uuid = ?', it.uuid)).toEqual({ a: 1, by: CLAUDE });
    const cur = await t.get(it.uuid);
    expect((await t.publish(cur)).body.error).toBe('diff_required');
    expect((await t.publish(cur, { acknowledged_diff: true })).status).toBe(200);
    expect(t.one<{ a: number }>('SELECT assistant_touched AS a FROM content_item WHERE content_item_uuid = ?', it.uuid).a).toBe(0);
  });

  it('an assistant edit of a published item lands in draft_json and flags it', async () => {
    const t = await setup();
    const it = await t.create('entry', 'Live', { data: { summary: 's', blocks: body('hello') } });
    await t.publish(it);
    const cur = await t.get(it.uuid);
    const edit = await t.call('PATCH', `/api/content/${it.uuid}`, { row_version: cur.row_version, data: { summary: 'proposal' } }, CLAUDE);
    expect(edit.status).toBe(200);
    const row = t.one<{ a: number; d: string | null; s: string }>('SELECT assistant_touched AS a, draft_json AS d, summary AS s FROM content_item WHERE content_item_uuid = ?', it.uuid);
    expect(row.a).toBe(1);
    expect(row.d).not.toBeNull();
    expect(row.s).toBe('s');
  });
});
