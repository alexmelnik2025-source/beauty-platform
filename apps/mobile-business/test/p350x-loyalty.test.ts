import { expect, it } from 'vitest';
import type { LoyaltyProgram, LoyaltyTransaction } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { cashbackForm, cashbackToSave, operationLine } from '../src/loyalty';

const program: LoyaltyProgram = {
  enabled: true,
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 5000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
  earnRules: [],
  version: 7,
};

it('defaults only missing cashback settings and keeps explicit zeroes and exclusions', () => {
  const form = cashbackForm({
    ...program,
    cashbackPercent: 0,
    spendPercent: 0,
    spendServices: false,
    minimumBalanceGrosze: 0,
  });
  expect(cashbackToSave(form, program.version)).toEqual({
    body: {
      version: 7,
      enabled: true,
      cashbackPercent: 0,
      spendPercent: 0,
      minimumBalanceGrosze: 0,
      validityMonths: 12,
      spendServices: false,
      spendProducts: true,
      spendServiceIds: [],
      spendProductIds: [],
    },
  });
});

const limits = {
  cashbackPercent: 50,
  spendPercent: 100,
  validityMonths: 1200,
  minimumBalanceGrosze: 10_000_000,
};
const form = cashbackForm({ ...program, ...limits });

it('round trips the largest cashback settings together', () => {
  expect(cashbackToSave(form, program.version).body).toMatchObject(limits);
});

it.each([
  ['cashback', '51'],
  ['spendCap', '101'],
  ['months', '1201'],
  ['months', '0'],
  ['minBalance', '100000,01'],
  ['minBalance', ''],
])('rejects %s = %j without returning a partial update', (field, value) => {
  expect(cashbackToSave({ ...form, [field]: value }, program.version)).toEqual({ field });
});

it.each([
  [{ points: 0 }, '€0.00'],
  [{ balanceAfter: 0 }, 'balance: €0.00'],
  [{ points: 0.01, balanceAfter: 99999.99 }, '+€0.01 · balance: €99,999.99'],
] as const)('shows only reported amounts for an undated operation %j', (entry, expected) => {
  expect(
    operationLine(entry as LoyaltyTransaction, DICTIONARIES.en, 'en', 'Europe/Warsaw', 'EUR'),
  ).toBe(expected);
});
