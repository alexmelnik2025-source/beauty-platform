import { expect, it } from 'vitest';
import { validScan } from '../src/screens/productFormModel';

it('accepts GTIN check digits and keeps the leading zero of a scanned EAN', () => {
  for (const code of ['96385074', '720171984953', '0720171984953', '00720171984953'])
    expect(validScan(code)).toBe(true);
  for (const code of ['00000000', '0720171984954', '07201719A4953', '123456789'])
    expect(validScan(code)).toBe(false);
});
