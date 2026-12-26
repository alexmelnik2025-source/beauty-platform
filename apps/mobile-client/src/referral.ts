import type { ClientLoyaltyCard, Locale } from './api';
import { formatPercent, formatPrice, LOCALE_TAGS } from './format';
import { fill } from './i18n';
import { referralWords } from './referralWords';
import type { ShareMessage } from './share';

/**
 * "Refer a friend" (owner 26.12.2026): what the card in "My bonuses" says. No React Native here,
 * so it is tested in Vitest (test/referral.test.ts).
 */
export type Referral = NonNullable<ClientLoyaltyCard['referral']>;
export type ReferralFriend = Referral['friends'][number];

/** "Znajomy dostanie −15% na pierwszą wizytę. Ty — 20 zł w bonusach po tej wizycie." */
export function referralTerms(referral: Referral, currency: string, locale: Locale): string {
  return fill(referralWords[locale].terms, {
    percent: formatPercent(referral.friendPercent, locale),
    amount: formatPrice(referral.rewardGrosze, currency, locale),
  });
}

/** The ready text for the phone's share sheet: the salon, the code, the discount and the link. */
export function referralShare(
  referral: Referral,
  salon: string,
  url: string,
  locale: Locale,
): ShareMessage {
  const message = fill(referralWords[locale].shareText, {
    salon,
    code: referral.code,
    percent: formatPercent(referral.friendPercent, locale),
    url,
  });
  return { message, url, title: salon };
}

/** "12 grudnia": the day of the friend's visit, as the salon's calendar has it. */
export function referralDay(date: string, locale: Locale): string {
  const day = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(day.getTime())) return date;
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(day);
}

/** One row of "who came with my code": the first name, the day and what it brought. */
export function referralFriend(friend: ReferralFriend, currency: string, locale: Locale) {
  const w = referralWords[locale];
  const rewarded = friend.status === 'rewarded';
  return {
    name: friend.firstName?.trim() || w.friend,
    detail: fill(rewarded ? w.visited : w.booked, { date: referralDay(friend.date, locale) }),
    rewarded,
    badge: rewarded ? '+' + formatPrice(friend.rewardGrosze, currency, locale) : w.waiting,
  };
}
