import { describe, expect, it } from 'vitest';
import { isHttpsUrl, slugProblem, slugify } from './slug.ts';

describe('slugs', () => {
  it('makes a slug from a name', () => {
    expect(slugify('Café & Crème')).toBe('cafe-creme');
    expect(slugify('  --Hello   World--  ')).toBe('hello-world');
    expect(slugify('!!!')).toBe('untitled');
  });
  it('explains what is wrong', () => {
    expect(slugProblem('')).toBeNull();
    expect(slugProblem('good-slug-2')).toBeNull();
    expect(slugProblem('Bad Slug')).toBe('invalid');
    expect(slugProblem('trailing-')).toBe('invalid');
    expect(slugProblem('double--dash')).toBe('invalid');
    expect(slugProblem('a'.repeat(101))).toBe('too_long');
    expect(slugProblem('news', ['news'])).toBe('taken');
  });
  it('accepts https links only', () => {
    expect(isHttpsUrl('https://example.com/a')).toBe(true);
    expect(isHttpsUrl('http://example.com')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
  });
});
