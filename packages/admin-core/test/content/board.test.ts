import { describe, expect, it } from 'vitest';
import { CLAUDE, setup } from './harness.ts';

describe('board', () => {
  it('creates cards, lists them by stage in order, and fills every stage column', async () => {
    const t = await setup();
    const a = (await t.call('POST', '/api/board/cards', { title: 'Idea A' })).body.card;
    const b = (await t.call('POST', '/api/board/cards', { title: 'Idea B', notes: 'n', platform_code: 'instagram', site: 'main' })).body.card;
    const c = (await t.call('POST', '/api/board/cards', { title: 'Draft C', stage_code: 'drafting' })).body.card;
    expect(a).toMatchObject({ stage: 'idea', row_version: 1, content: null });
    expect(b).toMatchObject({ site: 'main', platform: 'instagram', notes: 'n' });
    const board = (await t.call('GET', '/api/board')).body.stages;
    expect(board.map((s: { code: string }) => s.code)).toEqual(['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled']);
    expect(board[0].cards.map((x: { title: string }) => x.title)).toEqual(['Idea A', 'Idea B']);
    expect(board[1].cards.map((x: { uuid: string }) => x.uuid)).toEqual([c.uuid]);
    expect((await t.call('GET', '/api/board?stage=drafting')).body.stages).toHaveLength(1);
    expect((await t.call('GET', '/api/board?stage=nope')).status).toBe(422);
    expect((await t.call('GET', '/api/board?site=main')).body.stages[0].cards).toHaveLength(1);
    expect((await t.call('POST', '/api/board/cards', { title: 'x', stage_code: 'bogus' })).status).toBe(422);
    expect((await t.call('POST', '/api/board/cards', { title: 'x', site: 'nope' })).status).toBe(404);
  });

  it('moves a card to a stage, before another card, and refuses a stale version', async () => {
    const t = await setup();
    const a = (await t.call('POST', '/api/board/cards', { title: 'A' })).body.card;
    const b = (await t.call('POST', '/api/board/cards', { title: 'B' })).body.card;
    const c = (await t.call('POST', '/api/board/cards', { title: 'C', stage_code: 'drafting' })).body.card;
    const m = await t.call('POST', `/api/board/cards/${b.uuid}/move`, { row_version: 1, stage_code: 'drafting', before_uuid: c.uuid });
    expect(m.body.card).toMatchObject({ stage: 'drafting', row_version: 2 });
    expect((await t.call('GET', '/api/board?stage=drafting')).body.stages[0].cards.map((x: { title: string }) => x.title)).toEqual(['B', 'C']);
    expect((await t.call('POST', `/api/board/cards/${a.uuid}/move`, { row_version: 9, stage_code: 'posted' })).body.error).toBe('stale_row_version');
    expect((await t.call('POST', `/api/board/cards/${a.uuid}/move`, { row_version: 1, stage_code: 'posted', before_uuid: c.uuid })).body.error).toBe('unknown_sibling');
    expect(t.count('audit_log', "action_code = 'board.move'")).toBe(1);
  });

  it('links a card to a draft and back, shows its status, and edits the card', async () => {
    const t = await setup();
    const it = await t.create('entry', 'The draft');
    const card = (await t.call('POST', '/api/board/cards', { title: 'Write it' })).body.card;
    const linked = await t.call('POST', `/api/board/cards/${card.uuid}/link`, { row_version: 1, content_uuid: it.uuid });
    expect(linked.body.card.content).toEqual({ uuid: it.uuid, title: 'The draft', status: 'draft' });
    expect((await t.call('POST', `/api/board/cards/${card.uuid}/link`, { row_version: 2, content_uuid: '01900000-0000-7000-8000-0000000000aa' })).body.error).toBe('invalid_content');
    const edit = await t.call('PATCH', `/api/board/cards/${card.uuid}`, { row_version: 2, title: 'Write it well', due_at: '2026-12-01T09:00:00Z' });
    expect(edit.body.card).toMatchObject({ title: 'Write it well', due_at: '2026-12-01T09:00:00Z' });
    expect((await t.call('PATCH', `/api/board/cards/${card.uuid}`, { row_version: 3 })).body.changed).toBe(false);
    const unlinked = await t.call('POST', `/api/board/cards/${card.uuid}/link`, { row_version: 3, content_uuid: null });
    expect(unlinked.body.card.content).toBeNull();
  });

  it('Claude may create, edit and move cards but not remove them; removal is a soft delete', async () => {
    const t = await setup();
    const card = (await t.call('POST', '/api/board/cards', { title: 'From Claude' }, CLAUDE)).body.card;
    expect(card.modified_by).toBe('assistant:claude');
    expect((await t.call('POST', `/api/board/cards/${card.uuid}/move`, { row_version: 1, stage_code: 'drafting' }, CLAUDE)).status).toBe(200);
    expect((await t.call('DELETE', `/api/board/cards/${card.uuid}?row_version=2`, undefined, CLAUDE)).status).toBe(403);
    expect((await t.call('DELETE', `/api/board/cards/${card.uuid}?row_version=2`)).body.deleted).toBe(true);
    expect(t.count('board_cards')).toBe(1);
    expect((await t.call('GET', `/api/board/cards/${card.uuid}`)).status).toBe(404);
  });
});
