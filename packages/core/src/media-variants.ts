/**
 * The one image-variant plan: the browser makes these files, the Worker validates against the same plan, the site
 * builds its srcset from it. Images never pass through a Worker for resizing (standards/EDITING.md).
 * R2 keys are `<media_uuid>/v<n>/<variant>.<ext>` (standards/DATA_RULES.md "Media keys").
 */
export const MEDIA_VARIANT_WIDTHS_PX = [640, 1280, 2400] as const;
export const MEDIA_SHARE = { code: 'share', width_px: 1200, height_px: 630, content_type: 'image/jpeg' } as const;
export const MEDIA_ORIGINAL_MAX_BYTES = 25 * 1024 * 1024;
export const MEDIA_VARIANT_MAX_BYTES = 10 * 1024 * 1024;
export const MEDIA_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
export const MEDIA_MAX_DIMENSION_PX = 30000;
export const MEDIA_ORIGINAL_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'] as const;
/** Documents are matched by declared type AND extension; the bytes are checked only for PDF (magic number). */
export const MEDIA_DOCUMENT_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export interface VariantPlan {
  code: string;
  width_px: number;
  height_px: number;
  content_type: 'image/webp' | 'image/jpeg';
}
export interface Variant extends VariantPlan {
  size_bytes: number;
}

/** Widths never upscale. An original narrower than every width gets one variant at its own width (always a thumbnail). */
export function variantPlan(widthPx: number, heightPx: number): VariantPlan[] {
  const widths = MEDIA_VARIANT_WIDTHS_PX.filter((w) => w <= widthPx);
  const plan = (widths.length ? widths : [widthPx]).map(
    (w): VariantPlan => ({ code: String(w), width_px: w, height_px: Math.max(1, Math.round((heightPx * w) / widthPx)), content_type: 'image/webp' }),
  );
  return [...plan, { ...MEDIA_SHARE }];
}

/** Largest 1200:630 rectangle inside the image, centred on the focal point (0..1) and pushed back inside the edges. */
export function shareCrop(widthPx: number, heightPx: number, focalX: number, focalY: number) {
  const ratio = MEDIA_SHARE.width_px / MEDIA_SHARE.height_px;
  const wide = widthPx / heightPx > ratio;
  const sw = wide ? Math.min(widthPx, Math.round(heightPx * ratio)) : widthPx;
  const sh = wide ? heightPx : Math.min(heightPx, Math.round(widthPx / ratio));
  const at = (focal: number, size: number, whole: number) => Math.min(whole - size, Math.max(0, Math.round(focal * whole - size / 2)));
  return { sx: at(focalX, sw, widthPx), sy: at(focalY, sh, heightPx), sw, sh };
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', ...MEDIA_DOCUMENT_TYPES };
export const extensionOf = (contentType: string): string | undefined => EXT[contentType];

/** `<media_uuid>/v<n>/<variant>.<ext>`; `code` is a variant code, 'original' or 'file' (documents). */
export function variantKey(mediaUuid: string, version: number, code: string, contentType: string): string {
  const ext = EXT[contentType];
  if (!ext) throw new Error(`no extension for ${contentType}`);
  return `${mediaUuid}/v${version}/${code}.${ext}`;
}

const ascii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Type from the first bytes, never from the file name or declared type. SVG and everything else: null. */
export function sniffImageType(b: Uint8Array): (typeof MEDIA_ORIGINAL_TYPES)[number] | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 'PNG\r\n') && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'image/gif';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  if (ascii(b, 4, 'ftyp') && (ascii(b, 8, 'avif') || ascii(b, 8, 'avis'))) return 'image/avif';
  return null;
}

export const isPdf = (b: Uint8Array): boolean => ascii(b, 0, '%PDF-');
