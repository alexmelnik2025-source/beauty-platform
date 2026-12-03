import { expect, it } from 'vitest';
import { voucherLookupCode } from '../src/vouchers';

it.each([
  [' abcd ‑ 1234 ', 'ABCD1234'],
  ['abcd‐12 34', 'ABCD1234'],
  ['abcd-1234', 'ABCD1234'],
  [' --- ', null],
  ['abc', null],
  ['áBCD1234', null],
  ['a'.repeat(21), null],
] as const)('normalizes the printed voucher code %j', (input, expected) => {
  expect(voucherLookupCode(input)).toBe(expected);
});
