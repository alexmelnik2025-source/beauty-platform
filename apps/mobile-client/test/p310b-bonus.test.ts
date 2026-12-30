import { expect, it } from 'vitest';
import { bonusMoney, couponLastDay, extraText } from '../src/bonus';
import { DICTIONARIES } from '../src/i18n';

it.each([null, ''])('does not present a missing balance (%j) as zero', (amount) => {
  expect(bonusMoney(amount as unknown as number, 'pl')).toBe('—');
});

it('does not sign a placeholder', () => {
  expect(bonusMoney(1, 'en', true, '')).toBe('—');
});

it('does not sign a ledger entry rounded to zero', () => {
  expect(bonusMoney(0.001, 'en', true)).toBe(bonusMoney(0, 'en'));
  expect(bonusMoney(-0.001, 'en', true)).toBe(bonusMoney(0, 'en'));
});

it.each(['2027-02-30T00:00:00Z', '2027-01-24T00:00:00'])(
  'does not invent a coupon deadline from %s',
  (end) => {
    expect(couponLastDay(end, 'en')).toBe('—');
  },
);

const rule = {
  name: 'Weekend',
  weekdays: [7],
  staffNames: ['Kasia'],
  withinDays: 1,
  multiplier: 2,
  extraPoints: 0,
};

it.each([
  [{ weekdays: null }, 'with Kasia · when you come back within 1 day'],
  [{ staffNames: undefined }, 'Sun · when you come back within 1 day'],
  [{ weekdays: [0, 7, 8, 1.5] }, 'Sun · with Kasia · when you come back within 1 day'],
] as const)('keeps the known bonus conditions for %j', (partial, expected) => {
  const incomplete = { ...rule, ...partial } as unknown as typeof rule;
  expect(extraText(DICTIONARIES.en, incomplete, 'en')).toBe(expected);
});
