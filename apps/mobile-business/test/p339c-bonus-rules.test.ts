import { expect, it } from 'vitest';
import type { LoyaltyBonusRules, LoyaltyReward } from '../src/api';
import { bonusRows, bonusToSave, EMPTY_BONUS, type BonusRow } from '../src/bonusRules';
import { rewardChoices, showBonusCard } from '../src/clientBonus';
import { cashbackToSave } from '../src/loyalty';

const rule = {
  id: 'r',
  name: 'Bonus',
  staff: [{ id: 's', displayName: 'A' }],
  weekdays: [7, 1, 7],
  multiplier: 2,
  extraPoints: 0,
  withinDays: null,
};

it('does not turn a broken rule into an unrestricted bonus or drop its position', () => {
  for (const broken of [
    null,
    { ...rule, multiplier: '2' },
    { ...rule, extraPoints: '1' },
    { ...rule, withinDays: '30' },
    { ...rule, staff: undefined },
    { ...rule, staff: [null] },
    { ...rule, weekdays: '17' },
    { ...rule, weekdays: ['1'] },
    { ...rule, name: 4 },
  ]) {
    const rows = bonusRows({ rules: [rule, broken] } as unknown as LoyaltyBonusRules);
    expect(bonusToSave(rows)).toMatchObject({ ok: false, row: 1 });
  }
});

it('never saves a missing list as a request to delete all rules', () => {
  for (const data of [null, {}, { rules: '[]' }]) {
    expect(bonusToSave(bonusRows(data as unknown as LoyaltyBonusRules))).toMatchObject({
      ok: false,
    });
  }
});

it('rejects incomplete drafts without coercing numbers or defaulting absent fields', () => {
  for (const [field, problem] of [
    ['multiplier', 'multiplier'],
    ['extraPoints', 'extra'],
    ['withinDays', 'within'],
  ] as const) {
    for (const value of [undefined, null, 2, '1e1']) {
      const row = { ...EMPTY_BONUS, name: 'Bonus', [field]: value } as BonusRow;
      expect(bonusToSave([row])).toEqual({ ok: false, problem, row: 0 });
    }
  }
});

it('sorts a copy and keeps the original restrictions and draft intact', () => {
  const input = { rules: [rule] };
  const original = structuredClone(input);
  const rows = bonusRows(input);
  expect(rows[0]?.weekdays).not.toBe(rule.weekdays);
  const draft = structuredClone(rows);
  expect(bonusToSave(rows)).toMatchObject({
    ok: true,
    save: { rules: [{ staffIds: ['s'], weekdays: [1, 7] }] },
  });
  expect(rows).toEqual(draft);
  expect(input).toEqual(original);
});

const reward = {
  id: 'a',
  name: 'A',
  kind: 'discount_percent',
  discountPercent: 1,
  cost: 1,
  sortOrder: 0,
  archivedAt: null,
} as LoyaltyReward;
it('only offers whole discounts from 1 to 100 and requires the full cost', () => {
  const high = { ...reward, id: 'b', cost: 2, discountPercent: 100 };
  const invalid = [undefined, null, '10', 0, 1.5, 101].map((discountPercent) => ({
    ...reward,
    discountPercent,
  }));
  const list = [high, ...invalid, reward] as LoyaltyReward[];
  const original = structuredClone(list);
  expect(rewardChoices({ balance: 1 }, list)).toEqual([
    { reward, enough: true },
    { reward: high, enough: false },
  ]);
  expect(rewardChoices({ balance: 0 }, [reward])[0]?.enough).toBe(false);
  expect(list).toEqual(original);
});

it('does not show an inactive empty card based on a numeric string', () => {
  const empty = { balance: 0, lifetimeEarned: 0, coupons: [], transactions: [] };
  for (const field of ['balance', 'lifetimeEarned']) {
    expect(showBonusCard({ ...empty, [field]: '1' }, false)).toBe(false);
  }
});

it('checks cashback, spending and minimum balance bounds in grosze', () => {
  const form = {
    enabled: true,
    cashback: '0',
    months: '',
    minBalance: '0',
    spendCap: '0',
    spendServices: true,
    spendProducts: true,
    spendServiceIds: [],
    spendProductIds: [],
  };
  expect(cashbackToSave(form, 1).body).toMatchObject({
    cashbackPercent: 0,
    spendPercent: 0,
    minimumBalanceGrosze: 0,
  });
  expect(
    cashbackToSave({ ...form, cashback: '50', spendCap: '100', minBalance: '100000,00' }, 1).body,
  ).toMatchObject({ cashbackPercent: 50, spendPercent: 100, minimumBalanceGrosze: 10000000 });
  for (const [field, value] of [
    ['cashback', '51'],
    ['spendCap', '101'],
    ['minBalance', '100000.01'],
    ['minBalance', '-0.01'],
  ] as const) {
    expect(cashbackToSave({ ...form, [field]: value }, 1)).toEqual({ field });
  }
});
