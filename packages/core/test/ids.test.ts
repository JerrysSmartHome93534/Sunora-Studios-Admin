import { expect, it } from 'vitest';
import { uuidv7 } from '../src/ids.ts';

it('uuidv7 has version 7, variant 10xx, embeds the timestamp and sorts by time', () => {
  const a = uuidv7(1_700_000_000_000);
  const b = uuidv7(1_700_000_001_000);
  expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(parseInt(a.replace(/-/g, '').slice(0, 12), 16)).toBe(1_700_000_000_000);
  expect(a < b).toBe(true);
});
