import { describe, expect, it } from 'vitest';
import {
  FRIEND_PERCENTS,
  referralDraft,
  referralMoney,
  referralTerms,
  REWARD_AMOUNTS,
} from '../src/referral';
import { referralWords } from '../src/referralWords';

const saved = { enabled: true, friendPercent: 15, rewardGrosze: 2000 };

describe('"Refer a friend" settings (Akcje → Poleć znajomego)', () => {
  it('offers the chips of the sketch: 10/15/20 % and 10/20/30 zł', () => {
    expect(FRIEND_PERCENTS).toEqual([10, 15, 20]);
    expect(REWARD_AMOUNTS.map((grosze) => referralMoney(grosze, 'PLN', 'ru'))).toEqual([
      '10 zł',
      '20 zł',
      '30 zł',
    ]);
    // Zloty reads "zł" in every language; other currencies keep their code.
    expect(referralMoney(14000, 'PLN', 'en')).toBe('140 zł');
    expect(referralMoney(2550, 'PLN', 'uk')).toBe('25,50 zł');
    expect(referralMoney(2000, 'EUR', 'en')).toBe('20 EUR');
  });

  it('opens what is saved on its chip, or on "other" with the number in the field', () => {
    expect(referralDraft(saved)).toEqual({
      enabled: true,
      percent: 15,
      percentText: '',
      reward: 2000,
      rewardText: '',
    });
    expect(referralDraft({ enabled: false, friendPercent: 25, rewardGrosze: 4550 })).toEqual({
      enabled: false,
      percent: 'other',
      percentText: '25',
      reward: 'other',
      rewardText: '45,50',
    });
  });

  it('sends the switch and the two numbers', () => {
    expect(referralTerms(referralDraft(saved))).toEqual({ terms: saved });
    const draft = referralDraft(saved);
    expect(referralTerms({ ...draft, enabled: false, percent: 20, reward: 3000 })).toEqual({
      terms: { enabled: false, friendPercent: 20, rewardGrosze: 3000 },
    });
    expect(
      referralTerms({
        ...draft,
        percent: 'other',
        percentText: ' 35 ',
        reward: 'other',
        rewardText: '45,5',
      }),
    ).toEqual({ terms: { enabled: true, friendPercent: 35, rewardGrosze: 4550 } });
    // A chip wins over what was left in a hidden field.
    expect(referralTerms({ ...draft, percentText: 'abc', rewardText: 'abc' })).toEqual({
      terms: saved,
    });
  });

  it.each(['', '0', '101', '12.5', '-5', 'abc', '1e2'])(
    'asks to correct the percentage "%s" at its field',
    (percentText) => {
      const draft = { ...referralDraft(saved), percent: 'other' as const, percentText };
      expect(referralTerms(draft)).toEqual({ problem: 'badPercent' });
    },
  );

  it.each(['', '0', '0,00', '-10', 'abc', '100000000'])(
    'asks to correct the reward "%s" at its field',
    (rewardText) => {
      const draft = { ...referralDraft(saved), reward: 'other' as const, rewardText };
      expect(referralTerms(draft)).toEqual({ problem: 'badReward' });
    },
  );

  it('has every text in Polish, English, Ukrainian and Russian', () => {
    const keys = Object.keys(referralWords.pl).sort();
    for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
      const words: Record<string, string> = referralWords[locale];
      expect(Object.keys(words).sort()).toEqual(keys);
      for (const key of keys) {
        expect(words[key]!.trim()).not.toBe('');
        if (locale !== 'pl') expect(words[key]).not.toBe(referralWords.pl[key as 'title']);
      }
    }
  });
});
