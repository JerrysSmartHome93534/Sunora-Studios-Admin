// Length meters for the SEO panel, from the same limits the API's pre-publish checks use (@tpl/core/seo).
import { SEO_DESCRIPTION_MAX, SEO_DESCRIPTION_MIN, SEO_TITLE_MAX } from '@tpl/core/seo';

export type LengthState = 'empty' | 'short' | 'ok' | 'long';
export interface LengthMeter {
  length: number;
  state: LengthState;
  /** 0-100 fill of the bar (the max is 100%). */
  pct: number;
  min: number;
  max: number;
}

export function lengthMeter(text: string, min: number, max: number): LengthMeter {
  const length = text.trim().length;
  const state: LengthState = length === 0 ? 'empty' : length < min ? 'short' : length > max ? 'long' : 'ok';
  return { length, state, pct: Math.min(100, Math.round((length / max) * 100)), min, max };
}

/** The title search engines see: the SEO title, else the item title. Titles have no minimum. */
export const titleMeter = (seoTitle: string, title: string): LengthMeter => lengthMeter(seoTitle || title, 1, SEO_TITLE_MAX);
/** The description: the SEO description, else the summary. */
export const descriptionMeter = (seoDescription: string, summary: string): LengthMeter => lengthMeter(seoDescription || summary, SEO_DESCRIPTION_MIN, SEO_DESCRIPTION_MAX);

/** Canonical override: empty (none) or an https URL. */
export const canonicalOk = (v: string): boolean => v.trim() === '' || /^https:\/\/[^\s/]+/.test(v.trim());
