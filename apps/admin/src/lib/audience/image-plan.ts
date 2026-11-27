// Pure geometry for the upload pipeline: rotation, crop rectangle, focal point and the render jobs for the shared
// variant plan (packages/core/src/media-variants.ts). No canvas here, so it is unit-tested in Node.
import { MEDIA_SHARE, shareCrop, variantPlan } from '@tpl/core/media-variants';

export type Rotation = 0 | 90 | 180 | 270;
export interface Size {
  w: number;
  h: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}
export type CropPreset = 'free' | '1:1' | '16:9' | '4:3';
export const CROP_PRESETS: readonly CropPreset[] = ['free', '1:1', '16:9', '4:3'];
export const PRESET_RATIO: Record<CropPreset, number | null> = { free: null, '1:1': 1, '16:9': 16 / 9, '4:3': 4 / 3 };
export const MIN_CROP = 32;

export const rotateCw = (r: Rotation): Rotation => (((r + 90) % 360) as Rotation);
export const rotateCcw = (r: Rotation): Rotation => (((r + 270) % 360) as Rotation);
export const rotatedSize = (s: Size, r: Rotation): Size => (r === 90 || r === 270 ? { w: s.h, h: s.w } : { w: s.w, h: s.h });
export const fullRect = (s: Size): Rect => ({ x: 0, y: 0, w: s.w, h: s.h });

/** The largest rectangle of `ratio` (w/h) inside `box`, centred on `box`; with no ratio, the box itself. */
export function fitRatio(box: Rect, ratio: number | null): Rect {
  if (!ratio) return { ...box };
  const wide = box.w / box.h > ratio;
  const w = Math.round(wide ? box.h * ratio : box.w);
  const h = Math.round(wide ? box.h : box.w / ratio);
  return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h };
}

/** Size and position forced into the image bounds (never smaller than `min`, never outside). */
export function clampRect(r: Rect, bounds: Size, min = MIN_CROP): Rect {
  const w = Math.round(Math.min(bounds.w, Math.max(Math.min(min, bounds.w), r.w)));
  const h = Math.round(Math.min(bounds.h, Math.max(Math.min(min, bounds.h), r.h)));
  return { x: Math.round(Math.min(bounds.w - w, Math.max(0, r.x))), y: Math.round(Math.min(bounds.h - h, Math.max(0, r.y))), w, h };
}

export const moveRect = (r: Rect, dx: number, dy: number, bounds: Size): Rect => clampRect({ ...r, x: r.x + dx, y: r.y + dy }, bounds);

export type Handle = 'nw' | 'ne' | 'sw' | 'se';

/** Drag one corner by (dx, dy); the opposite corner stays put. A ratio keeps the shape; the rectangle stays inside `bounds`. */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, bounds: Size, ratio: number | null, min = MIN_CROP): Rect {
  const east = handle === 'ne' || handle === 'se';
  const south = handle === 'sw' || handle === 'se';
  const ax = east ? r.x : r.x + r.w;
  const ay = south ? r.y : r.y + r.h;
  const mx = Math.min(bounds.w, Math.max(0, (east ? r.x + r.w : r.x) + dx));
  const my = Math.min(bounds.h, Math.max(0, (south ? r.y + r.h : r.y) + dy));
  const maxW = east ? bounds.w - ax : ax;
  const maxH = south ? bounds.h - ay : ay;
  let w: number;
  let h: number;
  if (ratio) {
    const lo = Math.max(min, min * ratio);
    w = Math.max(lo, Math.abs(mx - ax));
    w = Math.max(Math.min(lo, maxW), Math.min(w, maxW, maxH * ratio));
    h = w / ratio;
  } else {
    w = Math.min(maxW, Math.max(Math.min(min, maxW), Math.abs(mx - ax)));
    h = Math.min(maxH, Math.max(Math.min(min, maxH), Math.abs(my - ay)));
  }
  w = Math.round(w);
  h = Math.round(h);
  return { x: east ? ax : ax - w, y: south ? ay : ay - h, w, h };
}

/** Changing the preset: the new shape is the largest of that ratio inside the current crop, around its centre. */
export const applyPreset = (current: Rect, preset: CropPreset): Rect => fitRatio(current, PRESET_RATIO[preset]);

export interface Edit {
  rotation: Rotation;
  /** In the rotated picture's pixels; null = the whole picture. */
  crop: Rect | null;
}
export const outputSize = (src: Size, e: Edit): Size => (e.crop ? { w: e.crop.w, h: e.crop.h } : rotatedSize(src, e.rotation));
/** True when nothing changes the picture: the browser then uploads the file exactly as chosen. */
export function isUntouched(src: Size, e: Edit): boolean {
  if (e.rotation !== 0) return false;
  const c = e.crop;
  return !c || (c.x === 0 && c.y === 0 && c.w === src.w && c.h === src.h);
}

// ---- focal point ------------------------------------------------------------------------------------------------

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
/** A pointer position inside the picture box -> focal point (0..1, three decimals). */
export function focalFromPoint(px: number, py: number, box: { width: number; height: number }): { x: number; y: number } {
  if (box.width <= 0 || box.height <= 0) return { x: 0.5, y: 0.5 };
  return { x: round3(clamp01(px / box.width)), y: round3(clamp01(py / box.height)) };
}
export const focalNudge = (f: { x: number; y: number }, dx: number, dy: number, step = 0.02): { x: number; y: number } => ({ x: round3(clamp01(f.x + dx * step)), y: round3(clamp01(f.y + dy * step)) });

// ---- the render jobs ----------------------------------------------------------------------------------------------

export interface RenderJob {
  code: string;
  width_px: number;
  height_px: number;
  type: 'image/webp' | 'image/jpeg';
  quality: number;
  /** The part of the (already rotated and cropped) picture to draw. */
  src: Rect;
}
/** Exactly the shared plan: web sizes (never upscaled), plus the 1200x630 share image cut around the focal point. */
export function renderJobs(widthPx: number, heightPx: number, focalX: number, focalY: number): RenderJob[] {
  return variantPlan(widthPx, heightPx).map((p): RenderJob => {
    if (p.code === MEDIA_SHARE.code) {
      const c = shareCrop(widthPx, heightPx, focalX, focalY);
      return { code: p.code, width_px: p.width_px, height_px: p.height_px, type: p.content_type, quality: 0.85, src: { x: c.sx, y: c.sy, w: c.sw, h: c.sh } };
    }
    return { code: p.code, width_px: p.width_px, height_px: p.height_px, type: p.content_type, quality: 0.82, src: { x: 0, y: 0, w: widthPx, h: heightPx } };
  });
}

/** `1.4 MB` style size for the file lists. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
