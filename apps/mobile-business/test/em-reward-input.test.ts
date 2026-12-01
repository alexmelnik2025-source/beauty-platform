import { describe, expect, it } from 'vitest';
import { EMPTY_REWARD_FULL, rewardToSave } from '../src/rewardEdit';

const form = { ...EMPTY_REWARD_FULL, name: 'Welcome', percent: ' 25 % ', cost: ' 5 ' };

describe('reward editor numeric fields', () => {
  it.each(['1e2', '0x19', '25.0'])('rejects %s at the corresponding field', (typed) => {
    expect(rewardToSave({ ...form, percent: typed })).toEqual({ ok: false, problem: 'percent' });
    expect(rewardToSave({ ...form, cost: typed })).toEqual({ ok: false, problem: 'cost' });
  });

  it('accepts the printed percent sign and ignores the discount on a free service', () => {
    expect(rewardToSave(form)).toMatchObject({
      ok: true,
      reward: { discountPercent: 25, cost: 5 },
    });
    expect(
      rewardToSave({ ...form, kind: 'free_service', serviceId: 'cut', percent: '1e2' }),
    ).toMatchObject({ ok: true, reward: { freeServiceId: 'cut', discountPercent: null } });
  });
});
