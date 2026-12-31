import { expect, it } from 'vitest';
import type { LoyaltyProgram, LoyaltyTransaction } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { cashbackForm, cashbackToSave, operationLine } from '../src/loyalty';

it.each([
  [1.005, -1.005, '+€1.01 · balance: -€1.01'],
  [-1.125, 1.125, '-€1.13 · balance: €1.13'],
  [-0.01, 0, '-€0.01 · balance: €0.00'],
  [NaN, Infinity, ''],
] as const)(
  'formats %s and the resulting balance to the nearest cent',
  (points, balanceAfter, expected) => {
    const entry = { points, balanceAfter } as LoyaltyTransaction;
    expect(operationLine(entry, DICTIONARIES.en, 'en', '', 'EUR')).toBe(expected);
  },
);

const form = cashbackForm({ enabled: true, minimumBalanceGrosze: 29 } as LoyaltyProgram);

it.each(['', '-0,01', '1.005', '100000,01'])(
  'rejects invalid cashback minimum %j',
  (minBalance) => {
    expect(cashbackToSave({ ...form, minBalance }, 1)).toEqual({ field: 'minBalance' });
  },
);

it('saves the original minimum and preserves a one-grosz edit on retry', () => {
  expect(cashbackToSave(form, 1).body?.minimumBalanceGrosze).toBe(29);
  const edit = { ...form, minBalance: '0,01' };
  const first = cashbackToSave(edit, 1);
  expect(first.body?.minimumBalanceGrosze).toBe(1);
  expect(cashbackToSave(edit, 1)).toEqual(first);
});
