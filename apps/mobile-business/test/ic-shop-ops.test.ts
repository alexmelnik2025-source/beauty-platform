import { describe, expect, it } from 'vitest';
import { parseBarcode } from '../src/barcode';
import { hasSaleStock, parseDelivery, stocktakeCount } from '../src/stock';

describe('shop quantities', () => {
  it.each([
    ['', null, undefined],
    [' 0 ', undefined, 0],
    ['-1', undefined, undefined],
    ['1.5', undefined, undefined],
    ['1,5', undefined, undefined],
    ['100000', 100_000, 100_000],
    ['100001', undefined, undefined],
  ] as const)('interprets %j for a delivery and a shelf count', (input, delivered, counted) => {
    expect(parseDelivery(input)).toBe(delivered);
    expect(stocktakeCount(input, 7)).toBe(counted);
  });

  it.each([
    [null, true],
    [0, false],
    [1, true],
    [5, true],
  ] as const)('checks whether one piece can be sold with %s in stock', (stock, allowed) =>
    expect(hasSaleStock(stock)).toBe(allowed),
  );
});

it('preserves leading zeroes and custom SKU hyphens when scanning a sale', () => {
  expect(parseBarcode(' 0360 0029 1452\r\n')).toBe('036000291452');
  expect(parseBarcode('036000291453')).toBeUndefined();
  expect(parseBarcode(' ic- 002\r\n')).toBe('IC-002');
});
