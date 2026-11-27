import { describe, expect, it } from 'vitest';
import { editorHref } from './editorLink.ts';

describe('editorHref', () => {
  it('opens pages on the Pages screen with ?item=', () => {
    expect(editorHref('page', 'abc')).toBe('/pages?item=abc');
    expect(editorHref('home', 'abc')).toBe('/pages?item=abc');
    expect(editorHref(null, 'a b')).toBe('/pages?item=a%20b');
  });
  it('opens entries under their collection', () => {
    expect(editorHref('entry', 'u1', 'publications')).toBe('/entries/publications/u1');
    expect(editorHref(undefined, 'u1', 'blog')).toBe('/entries/blog/u1');
  });
});
