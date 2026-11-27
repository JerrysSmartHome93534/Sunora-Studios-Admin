import { describe, expect, it } from 'vitest';
import { blockProblem, cleanBlocks, fillDefaults, newBlock } from './snippetBlocks.ts';

describe('snippet blocks', () => {
  it('starts each type with the fields its schema wants', () => {
    expect(newBlock('heading')).toEqual({ type: 'heading', level: 2, text: '' });
    expect(newBlock('divider')).toEqual({ type: 'divider' });
  });
  it('flags incomplete blocks', () => {
    expect(blockProblem(newBlock('image'))).toBe('image_needs_media');
    expect(blockProblem({ type: 'image', media_uuid: 'x' })).toBeNull();
    expect(blockProblem(newBlock('button'))).toBe('button_needs_label');
    expect(blockProblem({ type: 'embed', provider: 'youtube', url: 'http://x.test' })).toBe('embed_needs_https');
    expect(blockProblem({ type: 'embed', provider: 'youtube', url: 'https://youtu.be/x' })).toBeNull();
    expect(blockProblem({ type: 'rich_text', html: '' })).toBeNull();
  });
  it('drops empty optional text so the schema sees it absent', () => {
    expect(cleanBlocks([{ type: 'image', media_uuid: 'u', alt: '', caption: 'c' }])).toEqual([{ type: 'image', media_uuid: 'u', caption: 'c' }]);
  });
  it('fills text fields an old block lacks, so a form never binds to undefined', () => {
    expect(fillDefaults([{ type: 'image', media_uuid: 'u' }])).toEqual([{ type: 'image', media_uuid: 'u', alt: '', caption: '' }]);
    expect(fillDefaults([{ type: 'button', label: 'Go', href: '/contact/' }])).toEqual([{ type: 'button', label: 'Go', url: '/contact/' }]);
    expect(fillDefaults([{ type: 'divider' }])).toEqual([{ type: 'divider' }]);
  });
});
