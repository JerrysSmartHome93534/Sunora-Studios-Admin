import { describe, expect, it } from 'vitest';
import { variantPlan } from '@tpl/core/media-variants';
import {
  applyPreset, clampRect, fitRatio, focalFromPoint, focalNudge, formatBytes, fullRect, isUntouched, moveRect, outputSize, renderJobs, resizeRect, rotateCcw, rotateCw, rotatedSize, type Rect,
} from './image-plan.ts';

const B = { w: 1000, h: 600 };

describe('rotation', () => {
  it('turns in 90 degree steps and swaps the size', () => {
    expect(rotateCw(0)).toBe(90);
    expect(rotateCw(270)).toBe(0);
    expect(rotateCcw(0)).toBe(270);
    expect(rotatedSize(B, 90)).toEqual({ w: 600, h: 1000 });
    expect(rotatedSize(B, 180)).toEqual(B);
  });
});

describe('crop rectangle', () => {
  it('fitRatio: largest centred rectangle of that shape', () => {
    expect(fitRatio(fullRect(B), 16 / 9)).toEqual({ x: 0, y: 19, w: 1000, h: 563 });
    expect(fitRatio(fullRect(B), 1)).toEqual({ x: 200, y: 0, w: 600, h: 600 });
    expect(fitRatio(fullRect(B), 4 / 3)).toEqual({ x: 100, y: 0, w: 800, h: 600 });
    expect(fitRatio(fullRect(B), null)).toEqual(fullRect(B));
    expect(fitRatio(fullRect({ w: 600, h: 1000 }), 16 / 9)).toEqual({ x: 0, y: 331, w: 600, h: 338 });
  });
  it('applyPreset shrinks the current crop, keeping its centre', () => {
    const cur: Rect = { x: 100, y: 100, w: 400, h: 400 };
    const r = applyPreset(cur, '16:9');
    expect(r.w).toBe(400);
    expect(r.h).toBe(225);
    expect(r.x + r.w / 2).toBe(300);
    expect(Math.abs(r.y + r.h / 2 - 300)).toBeLessThanOrEqual(1);
    expect(applyPreset(cur, 'free')).toEqual(cur);
  });
  it('clampRect keeps the rectangle inside the picture and above the minimum', () => {
    expect(clampRect({ x: -50, y: 580, w: 300, h: 200 }, B)).toEqual({ x: 0, y: 400, w: 300, h: 200 });
    expect(clampRect({ x: 0, y: 0, w: 5000, h: 5000 }, B)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
    expect(clampRect({ x: 10, y: 10, w: 1, h: 1 }, B)).toMatchObject({ w: 32, h: 32 });
  });
  it('moveRect stops at the edges', () => {
    expect(moveRect({ x: 100, y: 100, w: 200, h: 200 }, 5000, -5000, B)).toEqual({ x: 800, y: 0, w: 200, h: 200 });
  });
  it('resizeRect free: the opposite corner stays, edges stop it', () => {
    const r: Rect = { x: 100, y: 100, w: 200, h: 200 };
    expect(resizeRect(r, 'se', 50, -50, B, null)).toEqual({ x: 100, y: 100, w: 250, h: 150 });
    expect(resizeRect(r, 'nw', -500, -500, B, null)).toEqual({ x: 0, y: 0, w: 300, h: 300 });
    expect(resizeRect(r, 'se', 5000, 5000, B, null)).toEqual({ x: 100, y: 100, w: 900, h: 500 });
    expect(resizeRect(r, 'se', -190, -190, B, null)).toMatchObject({ x: 100, y: 100, w: 32, h: 32 });
  });
  it('resizeRect with a ratio keeps the shape and the bounds', () => {
    const r: Rect = { x: 100, y: 100, w: 320, h: 180 };
    const a = resizeRect(r, 'se', 160, 0, B, 16 / 9);
    expect(a).toMatchObject({ x: 100, y: 100, w: 480 });
    expect(Math.abs(a.w / a.h - 16 / 9)).toBeLessThan(0.02);
    const b = resizeRect(r, 'se', 5000, 5000, B, 16 / 9);
    expect(b.x + b.w).toBeLessThanOrEqual(B.w);
    expect(b.y + b.h).toBeLessThanOrEqual(B.h);
    expect(Math.abs(b.w / b.h - 16 / 9)).toBeLessThan(0.02);
    const c = resizeRect(r, 'nw', -5000, -5000, B, 1);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.w).toBe(c.h);
  });
  it('outputSize and isUntouched', () => {
    expect(outputSize(B, { rotation: 90, crop: null })).toEqual({ w: 600, h: 1000 });
    expect(outputSize(B, { rotation: 0, crop: { x: 0, y: 0, w: 300, h: 200 } })).toEqual({ w: 300, h: 200 });
    expect(isUntouched(B, { rotation: 0, crop: null })).toBe(true);
    expect(isUntouched(B, { rotation: 0, crop: fullRect(B) })).toBe(true);
    expect(isUntouched(B, { rotation: 180, crop: null })).toBe(false);
    expect(isUntouched(B, { rotation: 0, crop: { x: 1, y: 0, w: 999, h: 600 } })).toBe(false);
  });
});

describe('focal point', () => {
  it('maps a pointer position to 0..1 and clamps', () => {
    expect(focalFromPoint(250, 150, { width: 1000, height: 600 })).toEqual({ x: 0.25, y: 0.25 });
    expect(focalFromPoint(-20, 9999, { width: 1000, height: 600 })).toEqual({ x: 0, y: 1 });
    expect(focalFromPoint(1, 1, { width: 0, height: 0 })).toEqual({ x: 0.5, y: 0.5 });
    expect(focalFromPoint(333, 1, { width: 1000, height: 1000 }).x).toBe(0.333);
  });
  it('nudges in steps and stays inside', () => {
    expect(focalNudge({ x: 0.5, y: 0.5 }, 1, -1)).toEqual({ x: 0.52, y: 0.48 });
    expect(focalNudge({ x: 0.99, y: 0.01 }, 5, -5)).toEqual({ x: 1, y: 0 });
  });
});

describe('render jobs follow the shared variant plan', () => {
  it('same codes and sizes as variantPlan, never upscaling, plus the share crop at the focal point', () => {
    for (const [w, h] of [[4000, 3000], [1500, 900], [500, 700], [2400, 1200]] as const) {
      const jobs = renderJobs(w, h, 0.5, 0.5);
      const plan = variantPlan(w, h);
      expect(jobs.map((j) => [j.code, j.width_px, j.height_px, j.type])).toEqual(plan.map((p) => [p.code, p.width_px, p.height_px, p.content_type]));
      for (const j of jobs.filter((x) => x.code !== 'share')) expect(j.width_px).toBeLessThanOrEqual(w);
    }
    expect(renderJobs(500, 700, 0.5, 0.5).map((j) => j.code)).toEqual(['500', 'share']);
  });
  it('share crop is 1200:630 in shape, inside the picture, and follows the focal point', () => {
    const left = renderJobs(3000, 2000, 0, 0.5).find((j) => j.code === 'share')!;
    const right = renderJobs(3000, 2000, 1, 0.5).find((j) => j.code === 'share')!;
    expect(left.src.x).toBe(0);
    expect(right.src.x + right.src.w).toBe(3000);
    expect(Math.abs(left.src.w / left.src.h - 1200 / 630)).toBeLessThan(0.01);
    expect(left.type).toBe('image/jpeg');
    expect(renderJobs(3000, 2000, 0.5, 0.5)[0]!.src).toEqual({ x: 0, y: 0, w: 3000, h: 2000 });
  });
});

describe('formatBytes', () => {
  it('reads like a person', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(50 * 1024)).toBe('50 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
