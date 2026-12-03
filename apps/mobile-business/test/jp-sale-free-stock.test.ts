import { expect, it } from 'vitest';
import { hasSaleStock } from '../src/stock';

it.each([
  [8, 2, true],
  [3, 2, true],
  [2, 2, false],
  [1, 2, false],
  [0, 0, false],
  [null, 2, true],
] as const)('checks a single sale against %s pieces with %s held', (stock, held, allowed) => {
  expect(hasSaleStock(stock, held)).toBe(allowed);
});
