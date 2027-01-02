import { describe, expect, it } from 'vitest';
import { parseTip, tipInput } from '../src/tip';

describe('tip field precision and limits', () => {
  it.each([
    ['000,00', 0, ''],
    ['000.07', 7, '0,07'],
    [' 12\u00a0345.6 ', 1_234_560, '12345,60'],
    ['99\u202f999,09', 9_999_909, '99999,09'],
    ['100\u202f000.00', 10_000_000, '100000'],
  ] as const)('normalizes %j when reopening the field', (typed, grosze, displayed) => {
    const saved = parseTip(typed);
    expect(saved).toBe(grosze);
    expect(tipInput(saved)).toBe(displayed);
  });

  it.each(['1,004', '1.005', '1,006', '100\u00a0000.001'])(
    'rejects fractional grosze in %j without rounding',
    (typed) => expect(parseTip(typed)).toBeNull(),
  );

  it.each([' -0.01 ', '-12\u00a0345,67', '100\u202f000.01', '999 999,99', '1 000 000,00'])(
    'rejects an out-of-range tip of %j',
    (typed) => expect(parseTip(typed)).toBeNull(),
  );
});
