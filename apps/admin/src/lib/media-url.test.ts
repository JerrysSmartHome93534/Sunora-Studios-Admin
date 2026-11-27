import { describe, expect, it } from 'vitest';
import { mediaUrl, pickWidthCode } from './media-url.ts';

const U = '018f0000-0000-7000-8000-000000000001';
const v = (...codes: string[]) => codes.map((c) => ({ code: c, width_px: /^\d+$/.test(c) ? Number(c) : null }));
const item = { media_uuid: U, current_version: 3, mime_type: 'image/png', variants: v('original', '640', '1280', '2400', 'share') };

describe('pickWidthCode', () => {
  it('smallest variant that is wide enough, else the widest', () => {
    expect(pickWidthCode(item.variants, 640)).toBe('640');
    expect(pickWidthCode(item.variants, 700)).toBe('1280');
    expect(pickWidthCode(item.variants, 5000)).toBe('2400');
    expect(pickWidthCode(v('original', '420', 'share'), 1280)).toBe('420');
    expect(pickWidthCode(v('file'), 640)).toBeNull();
    expect(pickWidthCode(undefined, 640)).toBeNull();
  });
});

describe('mediaUrl', () => {
  it('with a media host: <host>/<uuid>/v<n>/<variant>.<ext>', () => {
    expect(mediaUrl(item, 1280, 'media.example.com')).toBe(`https://media.example.com/${U}/v3/1280.webp`);
    expect(mediaUrl(item, 'share', 'media.example.com')).toBe(`https://media.example.com/${U}/v3/share.jpg`);
    expect(mediaUrl(item, 'original', 'media.example.com')).toBe(`https://media.example.com/${U}/v3/original.png`);
    expect(mediaUrl({ media_uuid: U, current_version: 1, mime_type: 'application/pdf' }, 'file', 'm.example.com')).toBe(`https://m.example.com/${U}/v1/file.pdf`);
  });
  it('an older version keeps its own key', () => {
    expect(mediaUrl(item, 640, 'media.example.com', 1)).toBe(`https://media.example.com/${U}/v1/640.webp`);
  });
  it('without a host: the admin Worker route, version in the query', () => {
    expect(mediaUrl(item, 640, null)).toBe(`/api/media/${U}/file/640?v=3`);
    expect(mediaUrl(item, 'original', null, 1)).toBe(`/api/media/${U}/file/original?v=1`);
    expect(mediaUrl({ media_uuid: U, variants: v('640') }, 640, null)).toBe(`/api/media/${U}/file/640`);
  });
  it('null when it cannot be built honestly', () => {
    expect(mediaUrl({ media_uuid: U, variants: v('640') }, 640, 'media.example.com')).toBeNull();
    expect(mediaUrl({ media_uuid: U, current_version: 1 }, 'original', 'media.example.com')).toBeNull();
    expect(mediaUrl({ media_uuid: U, current_version: 1 }, 640, 'media.example.com')).toBeNull();
  });
});
