import { describe, expect, it } from 'vitest';
import { referralDraft, referralMoney, referralTerms } from '../src/referral';
import { referralWords } from '../src/referralWords';

const saved = { enabled: true, friendPercent: 15, rewardGrosze: 2000 };

describe('Incomplete referral settings', () => {
  it.each([undefined, null])('leaves missing values (%s) blank for correction', (missing) => {
    const draft = referralDraft(
      JSON.parse(
        JSON.stringify({
          ...saved,
          friendPercent: missing,
          rewardGrosze: missing,
        }),
      ),
    );
    expect(draft).toEqual({
      enabled: true,
      percent: 'other',
      percentText: '',
      reward: 'other',
      rewardText: '',
    });
    expect(referralTerms(draft)).toEqual({ problem: 'badPercent' });
    expect(referralTerms({ ...draft, percent: 10 })).toEqual({ problem: 'badReward' });
  });
});

describe('Referral terms match the server limits', () => {
  it.each([0, -1, 1.5, NaN, 101])('rejects numeric discount %s', (percent) => {
    expect(referralTerms({ ...referralDraft(saved), percent })).toEqual({ problem: 'badPercent' });
  });
  it.each([-1, 0.5, 10_000_001, Infinity])('rejects numeric reward %s', (reward) => {
    expect(referralTerms({ ...referralDraft(saved), reward })).toEqual({ problem: 'badReward' });
  });
});

describe.each(['pl', 'en', 'uk', 'ru'] as const)('Referral labels in %s', (locale) => {
  it('distinguishes a missing bonus total from zero', () => {
    for (const total of [undefined, null, NaN]) {
      expect(referralMoney(total as number, 'PLN', locale)).toBe('—');
    }
  });
  it.each([0, 1, 2, 5, 11, 12, 13, 14, 22])(
    'shows %i zł without inflecting the currency sign',
    (amount) => {
      expect(referralMoney(amount * 100, 'PLN', locale)).toBe(amount + ' zł');
      expect(referralWords[locale].otherReward.replace('{currency}', 'zł')).toMatch(/\(zł\)$/);
    },
  );
});
