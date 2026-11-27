import { describe, expect, it } from 'vitest';
import { withScope } from './scope.ts';

describe('withScope', () => {
  it('adds site and locale with ? or &', () => {
    expect(withScope('/media', 'main', 'en')).toBe('/media?site=main&locale=en');
    expect(withScope('/pages?item=u1', 'main', 'en')).toBe('/pages?item=u1&site=main&locale=en');
    expect(withScope('/pages', null, null)).toBe('/pages');
    expect(withScope('/pages?item=u1', '', undefined)).toBe('/pages?item=u1');
  });
});
