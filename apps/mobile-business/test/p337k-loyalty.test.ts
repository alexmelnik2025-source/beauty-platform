import { expect, it } from 'vitest';
import type { LoyaltyAccount, LoyaltyReward, LoyaltyTiers } from '../src/api';
import { bonusRows, bonusToSave, EMPTY_BONUS } from '../src/bonusRules';
import { checkAdjustment, parseAdjustment } from '../src/clientBonus';
import { daysText, mergePromotion, newRule, type Rule } from '../src/happyHours';
import { rewardForm, rewardToSave } from '../src/rewardEdit';
import { tierRows, tiersToSave } from '../src/tiers';

it('keeps overlapping discounts separate through midnight and recognizes a retry after ID changes', () => {
  const form = { weekdays: [7], start: '23:55', end: '24:00', percent: '15', staffIds: [] };
  const last = newRule(form);
  if (!last.ok) throw new Error(last.problem);
  const earlier: Rule = {
    ...form,
    id: 'early',
    start: '23:00',
    discountPercent: 10,
    serviceIds: [],
    kind: 'hours',
    lastMinuteHours: null,
  };
  expect(mergePromotion([earlier], { add: last.rule })).toEqual([
    expect.objectContaining({ start: '23:00', end: '24:00', discountPercent: 10 }),
    last.rule,
  ]);
  const saved = { ...earlier, id: 'new', start: form.start, discountPercent: 15 };
  expect(mergePromotion([earlier, saved], { add: last.rule })).toBeNull();
  expect(newRule({ ...form, end: '00:00' })).toEqual({ ok: false, problem: 'hours' });
});

it('does not turn corrupt weekdays into a full week or a different day', () => {
  expect(daysText([0, 1, 2, 3, 4, 5, 6], 'en', 'All')).toBe('Mon, Tue, Wed, Thu, Fri, Sat');
  expect(daysText([7, 8, NaN, 1.5], 'en', 'All')).toBe('Sun');
});

it('distinguishes a missing spend threshold from zero and one grosz', () => {
  const data = {
    basis: 'spend',
    periodDays: 30,
    tiers: [0, 1, undefined].map((threshold, i) => ({
      id: String(i),
      name: String(i),
      threshold,
      discountPercent: 5,
    })),
  } as LoyaltyTiers;
  const rows = tierRows(data);
  expect(rows.map((r) => r.threshold)).toEqual(['0', '0,01', '']);
  expect(tiersToSave('spend', '30', rows)).toEqual({ ok: false, problem: 'threshold', row: 2 });
  expect(tiersToSave('spend', '30', rows.slice(0, 2))).toMatchObject({
    ok: true,
    save: { tiers: [{ threshold: 0 }, { threshold: 1 }] },
  });
});

it.each(['1 2,34', '1,2 3', '1\n234', '12 34'])('rejects broken grouping in %j', (threshold) => {
  expect(tiersToSave('spend', '365', [{ name: 'Gold', threshold, discountPercent: '10' }])).toEqual(
    { ok: false, problem: 'threshold', row: 0 },
  );
});

it('preserves the last grosz below the spend limit', () => {
  expect(
    tiersToSave('spend', '365', [
      { name: 'Gold', threshold: '999\u202f999,99', discountPercent: '10' },
    ]),
  ).toMatchObject({ ok: true, save: { tiers: [{ threshold: 99_999_999 }] } });
});

it('allows clearing bonus rules but rejects an ineffective rule and fractional extra points', () => {
  expect(bonusToSave(bonusRows({ rules: [] }))).toEqual({ ok: true, save: { rules: [] } });
  const base = { ...EMPTY_BONUS, name: 'Weekend', weekdays: [7, 6, 7], multiplier: '' };
  expect(bonusToSave([base])).toEqual({ ok: false, problem: 'nothing', row: 0 });
  expect(bonusToSave([{ ...base, extraPoints: '0,01' }])).toEqual({
    ok: false,
    problem: 'extra',
    row: 0,
  });
  expect(bonusToSave([{ ...base, extraPoints: '1' }])).toMatchObject({
    ok: true,
    save: { rules: [{ multiplier: 1, extraPoints: 1, weekdays: [6, 7] }] },
  });
});

it('distinguishes a confirmed one-grosz debit from an incomplete or ambiguous retry', () => {
  const parsed = parseAdjustment('−0,01', ' Refund ');
  if (!parsed.ok) throw new Error(parsed.problem);
  expect(parsed.points).toBe(-0.01);
  const before = { ...parsed, balance: 1, ids: ['old'] };
  const adjustment = { id: 'new', type: 'adjust', points: -0.01, note: 'Refund' };
  const account = { balance: 0.99, transactions: [adjustment, { id: 'old' }] } as LoyaltyAccount;
  expect(checkAdjustment(before, account)).toBe('applied');
  expect(checkAdjustment(before, { balance: 0.99 } as LoyaltyAccount)).toBe('unknown');
  expect(
    checkAdjustment(before, {
      ...account,
      transactions: [{ ...account.transactions[0]!, id: 'second' }, ...account.transactions],
    }),
  ).toBe('unknown');
});

it('keeps missing reward fields editable without displaying undefined or saving a discount', () => {
  const form = rewardForm({ kind: 'discount_percent' } as LoyaltyReward);
  expect(form).toMatchObject({ name: '', cost: '', percent: '', serviceIds: [] });
  expect(rewardToSave(form)).toEqual({ ok: false, problem: 'name' });
  expect(rewardToSave({ ...form, name: 'Gift', percent: '10', cost: '0,01' })).toEqual({
    ok: false,
    problem: 'cost',
  });
});
