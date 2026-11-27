// Where an image or file is served from, in one place (the editor preview, the pickers and the media library all use it).
//  - With a media host (production): `https://<host>/<media_uuid>/v<n>/<variant>.<ext>`, straight from R2 (standards/EDITING.md).
//  - Without one (demo, local): `/api/media/<media_uuid>/file/<variant>?v=<n>`, served by the admin Worker to signed-in people.
// An older `version` keeps working until nothing references it (media.ts "replace").
import { extensionOf } from '@tpl/core/media-variants';

export type VariantChoice = number | 'share' | 'original' | 'file';
export interface MediaUrlSource {
  media_uuid: string;
  current_version?: number;
  /** Type of the original (or the document); decides the extension of 'original' and 'file'. */
  mime_type?: string;
  variants?: { code: string; width_px: number | null }[];
}

/** The variant code to use for a wanted width: the smallest web variant that is at least that wide, else the widest there is. */
export function pickWidthCode(variants: MediaUrlSource['variants'], width: number): string | null {
  const widths = (variants ?? []).filter((v) => /^\d+$/.test(v.code)).map((v) => Number(v.code)).sort((a, b) => a - b);
  if (!widths.length) return null;
  return String(widths.find((w) => w >= width) ?? widths[widths.length - 1]);
}

/** The file extension for a variant code. Web sizes are webp, share is jpg, the original keeps its own type. */
function extFor(code: string, mime: string | undefined): string | null {
  if (code === 'share') return 'jpg';
  if (/^\d+$/.test(code)) return 'webp';
  return mime ? (extensionOf(mime) ?? null) : null;
}

/** URL of one variant, or null when it cannot be built (no version known with a media host, or an unknown file type). */
export function mediaUrl(item: MediaUrlSource, variant: VariantChoice, host: string | null, version: number | undefined = item.current_version): string | null {
  const code = typeof variant === 'number' ? pickWidthCode(item.variants, variant) : variant;
  if (!code) return null;
  if (!host) return `/api/media/${item.media_uuid}/file/${code}${version ? `?v=${version}` : ''}`;
  const ext = extFor(code, item.mime_type);
  if (!version || !ext) return null;
  return `https://${host}/${item.media_uuid}/v${version}/${code}.${ext}`;
}
