import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';
import {
  referralDay,
  referralFriend,
  referralShare,
  referralTerms,
  type Referral,
} from '../src/referral';

const referral: Referral = { code: 'ANNA7K2M', friendPercent: 15, rewardGrosze: 100, friends: [] };
const friend = {
  firstName: null,
  status: 'rewarded',
  date: '2024-02-29',
  rewardGrosze: 100,
} as const;
const url = 'https://example.org/book';

it.each(['2025-02-29', '2026-04-31'])('does not move %s into the next month', (date) => {
  expect(referralDay(date, 'pl')).toBe(date);
  expect(referralFriend({ ...friend, date }, 'PLN', 'pl').detail).toBe('wizyta —');
});

it.each(['', undefined, null])('keeps missing dates out of the booking text (%s)', (date) => {
  expect(
    referralFriend({ ...friend, status: 'waiting', date: date as string }, 'PLN', 'en').detail,
  ).toBe('visit booked for —');
});

it.each(LOCALES)('does not prefix an unavailable reward with a plus (%s)', (locale) => {
  expect(referralFriend(friend, '', locale).badge).toBe('—');
  expect(referralFriend({ ...friend, rewardGrosze: NaN }, 'PLN', locale).badge).toBe('—');
});

it.each(LOCALES)('keeps the code and link without inventing a missing discount (%s)', (locale) => {
  for (const friendPercent of [undefined, null, 0, -1, 101, 1.5]) {
    const incomplete = { ...referral, friendPercent } as Referral;
    const terms = referralTerms(incomplete, 'PLN', locale);
    const { message } = referralShare(incomplete, 'Salon', url, locale);
    expect(terms + message).not.toMatch(/NaN|%|undefined|null|[{}]/);
    expect(terms).toContain('1\u00a0zł');
    expect(message).toContain(referral.code);
    expect(message).toContain(url);
  }
});

it.each([
  ['pl', '29 lutego', 'w bonusach'],
  ['en', '29 February', 'in bonuses'],
  ['uk', '29 лютого', 'бонусами'],
  ['ru', '29 февраля', 'бонусами'],
] as const)('keeps the leap day and monetary units in %s', (locale, day, unit) => {
  expect(referralDay(friend.date, locale)).toBe(day);
  for (const n of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
    expect(referralTerms({ ...referral, rewardGrosze: n * 100 }, 'PLN', locale)).toContain(
      `${n}\u00a0zł ${unit}`,
    );
  }
});
