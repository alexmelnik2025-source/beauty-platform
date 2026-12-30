import { expect, it } from 'vitest';
import type { LoyaltyTransaction } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  cashbackToSave,
  earnGroups,
  operationLine,
  operationTitle,
  replaceEarnGroup,
} from '../src/loyalty';

const form = {
  enabled: true,
  cashback: '5',
  months: '',
  spendCap: '30',
  spendServices: true,
  spendProducts: true,
  spendServiceIds: [],
  spendProductIds: [],
};

it.each(['2 0', '1,2 3', '1\n000', '10 00', '2 ,50'])(
  'rejects split amounts like %j',
  (minBalance) => {
    expect(cashbackToSave({ ...form, minBalance }, 3)).toEqual({ field: 'minBalance' });
  },
);

it.each([
  [' 99 999,99 ', 9999999],
  ['100\u00a0000', 10000000],
  ['1\u202f000.01', 100001],
  ['0', 0],
] as const)('keeps %s in grosze', (minBalance, minimumBalanceGrosze) => {
  expect(cashbackToSave({ ...form, minBalance }, 3).body?.minimumBalanceGrosze).toBe(
    minimumBalanceGrosze,
  );
});

it.each(['05', '00'])('removes all unchecked members of the displayed %s group', (rate) => {
  const rows = replaceEarnGroup({ b: '3' }, null, rate, ['a']);
  const group = earnGroups([{ id: 'a', name: 'A' }], rows).find((g) => g.services.length)!;
  expect(replaceEarnGroup(rows, group.rate, '4', [])).toEqual({ b: '3' });
});

const entry: LoyaltyTransaction = {
  id: '1',
  customer: { id: 'c', name: 'Jan' },
  type: 'earn',
  points: 0.01,
  balanceAfter: 2,
  createdAt: '2026-12-28T23:05:00Z',
  appointmentId: null,
  reversesId: null,
  expiresAt: null,
  actorUserId: null,
  note: null,
};
const t = DICTIONARIES.en;

it('keeps the operation type if the customer is missing', () => {
  const partial: Partial<LoyaltyTransaction> = { ...entry };
  delete partial.customer;
  expect(operationTitle(partial as LoyaltyTransaction, t)).toBe(t.loyalty.types.earn);
});

it.each(['invalid', '', null])('keeps the amounts without inventing a date for %j', (createdAt) => {
  const line = operationLine(
    { ...entry, createdAt } as LoyaltyTransaction,
    t,
    'en',
    'Europe/Warsaw',
    'EUR',
  );
  expect(line).toBe('+€0.01 · ' + t.loyalty.balanceAfter.replace('{count}', '€2.00'));
});

it('shows the next day after midnight in Warsaw', () => {
  expect(operationLine(entry, t, 'en', 'Europe/Warsaw')).toMatch(/29 Dec 2026.*00:05/);
});

it('omits missing amounts instead of reporting zero or NaN', () => {
  const partial = {
    ...entry,
    points: null,
    balanceAfter: undefined,
  } as unknown as LoyaltyTransaction;
  expect(operationLine(partial, t, 'en', 'Europe/Warsaw')).toMatch(/^29 Dec 2026.*00:05$/);
});

it('keeps the amounts when the salon time zone is invalid', () => {
  expect(operationLine(entry, t, 'en', 'Unknown', 'EUR')).toBe('+€0.01 · balance: €2.00');
});
