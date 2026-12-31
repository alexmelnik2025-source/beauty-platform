import { expect, it } from 'vitest';
import { referralDraft, referralMoney, referralTerms } from '../src/referral';

const settings = { enabled: true, friendPercent: 100, rewardGrosze: 1 };

it.each([1, 99, 101, 1001, 9_999_999, 10_000_000])(
  'preserves %i grosze on repeated saves',
  (rewardGrosze) => {
    const saved = { ...settings, rewardGrosze };
    const draft = referralDraft(saved);
    expect(referralTerms(draft)).toEqual({ terms: saved });
    expect(referralTerms({ ...draft, rewardText: draft.rewardText.replace(',', '.') })).toEqual({
      terms: saved,
    });
  },
);

it.each([-1, 1.5, 10_000_001])(
  'leaves invalid reward %s blank and accepts a correction',
  (rewardGrosze) => {
    const draft = referralDraft({ ...settings, rewardGrosze });
    expect(draft.rewardText).toBe('');
    expect(referralTerms(draft)).toEqual({ problem: 'badReward' });
    expect(referralTerms({ ...draft, rewardText: '0,01' })).toEqual({ terms: settings });
  },
);

it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'does not display invalid bonus total %s',
  (total) => {
    expect(referralMoney(total, 'PLN', 'pl')).toBe('—');
  },
);

it('allows the total to exceed the limit for a single reward', () => {
  expect(referralMoney(10_000_001, 'PLN', 'pl')).toBe('100\u00a0000,01 zł');
});
