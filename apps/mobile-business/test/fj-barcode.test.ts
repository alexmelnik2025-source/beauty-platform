import { expect, it } from 'vitest';
import { matchesProductSearch, parseBarcode } from '../src/barcode';

it.each([
  ['0123 4565', '01234565'],
  ['036000 291452', '036000291452'],
  ['0 400638 133390', '0400638133390'],
])('validates the check digit and keeps leading zeros for %s', (scan, expected) => {
  expect(parseBarcode(scan)).toBe(expected);
  expect(parseBarcode(scan.slice(0, -1) + '9')).toBeUndefined();
});

it('finds grouped numeric scans and preserves custom SKU separators', () => {
  const product = { name: 'Wosk', barcode: '036000291452' };
  expect(matchesProductSearch(product, '0-36000 29145-2')).toBe(true);
  expect(matchesProductSearch(product, '0-36000 29145-9')).toBe(false);
  const custom = parseBarcode('ab-001');
  expect(custom).toBe('AB-001');
  expect(matchesProductSearch({ ...product, barcode: custom ?? null }, 'b- 00')).toBe(true);
  expect(matchesProductSearch({ ...product, barcode: custom ?? null }, 'b00')).toBe(false);
});

it('accepts 32 normalized characters and rejects oversized input', () => {
  const code = 'A'.repeat(32);
  expect(parseBarcode(code)).toBe(code);
  const oversized = code.repeat(1000);
  expect(parseBarcode(oversized)).toBeUndefined();
  expect(matchesProductSearch({ name: 'Wosk', barcode: code }, oversized)).toBe(false);
});
