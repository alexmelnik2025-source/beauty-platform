import { describe, expect, it } from 'vitest';
import { needsReorder } from '../src/stock';

describe('the Products order filter and delivery suggestions', () => {
  it.each([
    [true, 0, false, true],
    [true, 3, true, true],
    [true, 4, false, false],
    [true, null, false, false],
    [false, 0, true, false],
    [false, 1, true, false],
  ] as const)('active %s, stock %s, low %s', (active, stockQuantity, lowStock, expected) => {
    expect(needsReorder({ active, stockQuantity, lowStock })).toBe(expected);
  });
});
