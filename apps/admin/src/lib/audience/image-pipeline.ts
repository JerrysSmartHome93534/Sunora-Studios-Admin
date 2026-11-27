// The browser half of the upload: decode, rotate, crop, then make exactly the variant plan (render jobs from image-plan.ts)
// and post it as multipart. Images never pass through a Worker for resizing (standards/EDITING.md). Browser only.
import { MEDIA_DOCUMENT_MAX_BYTES, MEDIA_DOCUMENT_TYPES, MEDIA_MAX_DIMENSION_PX, MEDIA_ORIGINAL_MAX_BYTES, MEDIA_ORIGINAL_TYPES } from '@tpl/core/media-variants';
import { ApiError, NetworkError } from '#lib/api.ts';
import { isUntouched, outputSize, renderJobs, rotatedSize, type Edit, type Rect } from './image-plan.ts';

export class PipelineError extends Error {
  constructor(readonly code: 'unreadable' | 'too_big' | 'too_large_dimension' | 'bad_type' | 'cannot_encode') {
    super(code);
    this.name = 'PipelineError';
  }
}

export const ORIGINAL_ACCEPT = MEDIA_ORIGINAL_TYPES.join(',');
export const DOCUMENT_ACCEPT = Object.entries(MEDIA_DOCUMENT_TYPES).map(([mime, ext]) => `${mime},.${ext}`).join(',');
export { MEDIA_DOCUMENT_MAX_BYTES, MEDIA_ORIGINAL_MAX_BYTES };

export type FileKind = 'image' | 'document' | 'unsupported';
export function kindOfFile(f: File): FileKind {
  if ((MEDIA_ORIGINAL_TYPES as readonly string[]).includes(f.type)) return 'image';
  const ext = MEDIA_DOCUMENT_TYPES[f.type];
  if (ext && f.name.toLowerCase().endsWith(`.${ext}`)) return 'document';
  return 'unsupported';
}

export async function decodeImage(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PipelineError('unreadable');
  }
}

/** Draw the rotated picture, or just `crop` of it, onto a canvas of that size. */
export function drawEdited(bmp: ImageBitmap, rotation: Edit['rotation'], crop: Rect | null, outW: number, outH: number): OffscreenCanvas {
  const rot = rotatedSize({ w: bmp.width, h: bmp.height }, rotation);
  const c = crop ?? { x: 0, y: 0, w: rot.w, h: rot.h };
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(outW)), Math.max(1, Math.round(outH)));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(canvas.width / c.w, canvas.height / c.h);
  ctx.translate(-c.x, -c.y);
  if (rotation === 90) ctx.translate(rot.w, 0);
  else if (rotation === 180) ctx.translate(rot.w, rot.h);
  else if (rotation === 270) ctx.translate(0, rot.h);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(bmp, 0, 0);
  return canvas;
}

async function encode(canvas: OffscreenCanvas, type: string, quality: number): Promise<Blob> {
  const blob = await canvas.convertToBlob({ type, quality });
  // Some browsers silently answer PNG when they cannot make the asked type.
  if (blob.type !== type) throw new PipelineError('cannot_encode');
  return blob;
}

export interface PreparedImage {
  /** The file sent as `original`: the chosen file untouched, or the edited picture. */
  original: Blob;
  originalName: string;
  width_px: number;
  height_px: number;
  variants: Map<string, Blob>;
  plan: { code: string; width_px: number; height_px: number }[];
}

/** Check, decode, apply the edit and make every variant. `onStep(done, total)` reports progress. */
export async function prepareImage(file: File, edit: Edit, focal: { x: number; y: number }, onStep?: (done: number, total: number) => void): Promise<PreparedImage> {
  if (file.size > MEDIA_ORIGINAL_MAX_BYTES) throw new PipelineError('too_big');
  const bmp = await decodeImage(file);
  let source: ImageBitmap | null = null;
  try {
    const src = { w: bmp.width, h: bmp.height };
    const out = outputSize(src, edit);
    if (out.w > MEDIA_MAX_DIMENSION_PX || out.h > MEDIA_MAX_DIMENSION_PX) throw new PipelineError('too_large_dimension');
    const untouched = isUntouched(src, edit);
    let original: Blob = file;
    let originalName = file.name;
    if (!untouched) {
      const edited = drawEdited(bmp, edit.rotation, edit.crop, out.w, out.h);
      const png = file.type === 'image/png';
      original = await encode(edited, png ? 'image/png' : 'image/jpeg', 0.92);
      originalName = file.name.replace(/\.[^.]+$/, '') + (png ? '.png' : '.jpg');
      if (original.size > MEDIA_ORIGINAL_MAX_BYTES) throw new PipelineError('too_big');
      source = await createImageBitmap(edited);
    }
    const from = source ?? bmp;
    const jobs = renderJobs(from.width, from.height, focal.x, focal.y);
    const variants = new Map<string, Blob>();
    let done = 0;
    for (const j of jobs) {
      const canvas = new OffscreenCanvas(j.width_px, j.height_px);
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      if (j.type === 'image/jpeg') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, j.width_px, j.height_px);
      }
      ctx.drawImage(from, j.src.x, j.src.y, j.src.w, j.src.h, 0, 0, j.width_px, j.height_px);
      variants.set(j.code, await encode(canvas, j.type, j.quality));
      onStep?.(++done, jobs.length);
    }
    return { original, originalName, width_px: from.width, height_px: from.height, variants, plan: jobs.map((j) => ({ code: j.code, width_px: j.width_px, height_px: j.height_px })) };
  } finally {
    bmp.close();
    source?.close();
  }
}

export interface ImageText {
  alt: Record<string, string>;
  caption?: Record<string, string>;
  credit?: string;
}
export function imageForm(p: PreparedImage, text: ImageText | null, focal: { x: number; y: number }, rowVersion?: number): FormData {
  const form = new FormData();
  const meta: Record<string, unknown> = { width_px: p.width_px, height_px: p.height_px, variants: p.plan };
  if (rowVersion !== undefined) meta.row_version = rowVersion;
  else Object.assign(meta, { alt: text?.alt ?? {}, caption: text?.caption ?? {}, credit: text?.credit ?? '', focal_x: focal.x, focal_y: focal.y });
  form.set('meta', JSON.stringify(meta));
  form.set('original', p.original, p.originalName);
  for (const [code, blob] of p.variants) form.set(code, blob, `${code}.${blob.type === 'image/jpeg' ? 'jpg' : 'webp'}`);
  return form;
}
export function documentForm(file: File, text: { caption?: Record<string, string>; credit?: string } | null, rowVersion?: number): FormData {
  const form = new FormData();
  form.set('meta', JSON.stringify(rowVersion !== undefined ? { kind: 'document', row_version: rowVersion } : { kind: 'document', caption: text?.caption ?? {}, credit: text?.credit ?? '' }));
  form.set('file', file);
  return form;
}

/** POST multipart with upload progress (fetch has none). Errors are the same ApiError / NetworkError the rest of the console uses. */
export function postForm<T>(url: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('accept', 'application/json');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onerror = () => reject(new NetworkError());
    x.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      if (x.status >= 200 && x.status < 300) return resolve(body as T);
      const err = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : `http_${x.status}`;
      reject(new ApiError(x.status, err, body));
    };
    x.send(form);
  });
}
