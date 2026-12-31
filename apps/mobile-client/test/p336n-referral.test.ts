import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';
import { referralFriend, referralShare, referralTerms, type Referral } from '../src/referral';

const referral: Referral = { code: 'ANNA7K2M', friendPercent: 15, rewardGrosze: 1, friends: [] };
const friend = {
  firstName: null,
  status: 'rewarded',
  date: '2026-12-31',
  rewardGrosze: 1,
} as const;

it.each(LOCALES)('shares the same code once per invitation after a retry (%s)', (locale) => {
  const share = (code: string) =>
    referralShare({ ...referral, code }, 'Salon', 'https://example.org/book', locale);
  const first = share(referral.code);
  expect(first.message.split(referral.code)).toHaveLength(2);
  expect(share(referral.code.repeat(2)).message).not.toMatch(/ANNA7K2M|%/);
  expect(share(referral.code)).toEqual(first);
});

it.each(LOCALES)('keeps the last grosz in the offer and the credited reward (%s)', (locale) => {
  expect(referralTerms(referral, 'PLN', locale)).toContain('0,01\u00a0zł');
  expect(referralFriend({ ...friend, rewardGrosze: 1001 }, 'PLN', locale).badge).toBe(
    '+10,01\u00a0zł',
  );
});

it.each([undefined, null, -1, 1.5, 10_000_001])(
  'does not promise or credit an invalid reward of %s grosze',
  (value) => {
    const rewardGrosze = value as number;
    const missing = 'Znajomy dostanie −15% na pierwszą wizytę.\nTy — — w bonusach po tej wizycie.';
    expect.soft(referralTerms({ ...referral, rewardGrosze }, 'PLN', 'pl')).toBe(missing);
    expect(referralFriend({ ...friend, rewardGrosze }, 'PLN', 'pl').badge).toBe('—');
  },
);
