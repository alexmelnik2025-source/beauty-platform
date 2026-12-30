import { expect, it } from 'vitest';
import { referralDraft, referralMoney, referralTerms } from '../src/referral';

type Settings = Parameters<typeof referralDraft>[0];

it('keeps the saved reward when correcting a missing discount', () => {
  const draft = referralDraft({ enabled: true, rewardGrosze: 1250 } as Settings);
  expect(referralTerms(draft)).toEqual({ problem: 'badPercent' });
  expect(referralTerms({ ...draft, percentText: ' 20 ' })).toEqual({
    terms: { enabled: true, friendPercent: 20, rewardGrosze: 1250 },
  });
});

it('keeps the saved discount when correcting a missing reward', () => {
  const draft = referralDraft({ enabled: false, friendPercent: 12 } as Settings);
  expect(referralTerms(draft)).toEqual({ problem: 'badReward' });
  expect(referralTerms({ ...draft, rewardText: ' 12,50 ' })).toEqual({
    terms: { enabled: false, friendPercent: 12, rewardGrosze: 1250 },
  });
});

it.each([undefined, null, '', '  '])(
  'does not show an amount without a currency (%s)',
  (currency) => {
    expect(referralMoney(1250, currency as string, 'pl')).toBe('—');
  },
);

it('recognizes zloty regardless of case and surrounding whitespace', () => {
  expect(referralMoney(1250, ' plN\u00a0', 'en')).toBe('12,50 zł');
});
