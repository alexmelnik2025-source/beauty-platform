import { expect, it } from 'vitest';
import { EMPTY_REWARD_FULL, rewardToSave } from '../src/rewardEdit';

const discount = {
  ...EMPTY_REWARD_FULL,
  name: 'Welcome',
  percent: '100%',
  cost: '1',
  validityDays: '1',
};

it.each(['0 %', '-1%', '101 %'])(
  'rejects a discount of %s before reporting the cost',
  (percent) => {
    expect(rewardToSave({ ...discount, percent, cost: '-2' })).toEqual({
      ok: false,
      problem: 'percent',
    });
  },
);

it('reports nonpositive cost before negative validity and accepts a full discount after correction', () => {
  const invalid = { ...discount, validityDays: '-1' };
  for (const cost of [' 00 ', ' -2 ']) {
    expect(rewardToSave({ ...invalid, cost })).toEqual({ ok: false, problem: 'cost' });
  }
  expect(rewardToSave(invalid)).toEqual({ ok: false, problem: 'validity' });
  expect(rewardToSave(discount)).toMatchObject({
    ok: true,
    reward: { discountPercent: 100, cost: 1, couponValidityDays: 1 },
  });
});
