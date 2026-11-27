// Content board: stage order, grouping and the move payload. Pure, so the ordering rules are tested without a browser.
import type { BoardCard } from './types.ts';

export const STAGE_CODES = ['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled'] as const;
export type StageCode = (typeof STAGE_CODES)[number];
export const isStage = (code: string): code is StageCode => (STAGE_CODES as readonly string[]).includes(code);
/** The columns always shown; Cancelled sits behind a toggle. */
export const MAIN_STAGES: readonly StageCode[] = STAGE_CODES.filter((c) => c !== 'cancelled');

/** Cards sorted the way the board shows them: by sort_order, then uuid (stable for equal orders). */
export const sortCards = (cards: readonly BoardCard[]): BoardCard[] => [...cards].sort((a, b) => a.sort_order - b.sort_order || a.uuid.localeCompare(b.uuid));

/** One column per stage, in stage order, every column present (empty ones too). A card with an unknown stage lands in Idea. */
export function groupByStage(cards: readonly BoardCard[]): Record<StageCode, BoardCard[]> {
  const out = Object.fromEntries(STAGE_CODES.map((c) => [c, [] as BoardCard[]])) as Record<StageCode, BoardCard[]>;
  for (const c of sortCards(cards)) out[isStage(c.stage) ? c.stage : 'idea'].push(c);
  return out;
}

/**
 * The `before_uuid` the move API wants for a card now sitting at its place in `column`:
 * the card right after it, or null when it is last (the API then appends).
 */
export function beforeUuidFor(column: readonly { uuid: string }[], uuid: string): string | null {
  const i = column.findIndex((c) => c.uuid === uuid);
  return i >= 0 ? (column[i + 1]?.uuid ?? null) : null;
}

/** True when the card did not actually move (same column, same neighbour), so no request is needed. */
export function isSamePlace(before: Record<StageCode, readonly { uuid: string }[]>, stage: StageCode, column: readonly { uuid: string }[], uuid: string): boolean {
  const old = before[stage];
  const at = old.findIndex((c) => c.uuid === uuid);
  return at >= 0 && at === column.findIndex((c) => c.uuid === uuid) && old.length === column.length;
}

/** Cards for the chosen site plus cards not tied to any site. An empty `site` means all sites. */
export const forSite = (cards: readonly BoardCard[], site: string): BoardCard[] => (site ? cards.filter((c) => c.site === null || c.site === site) : [...cards]);
