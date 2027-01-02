import type { ClientLoyaltyCard, Locale } from './api';
import { formatPercent, formatPrice, LOCALE_TAGS } from './format';
import { DICTIONARIES, fill } from './i18n';
import { referralWords } from './referralWords';
import { shareMessage, type ShareMessage } from './share';

/**
 * "Refer a friend" (owner 26.12.2026): what the card in "My bonuses" says. No React Native here,
 * so it is tested in Vitest (test/referral.test.ts).
 */
export type Referral = NonNullable<ClientLoyaltyCard['referral']>;
export type ReferralFriend = Referral['friends'][number];

function referralReward(grosze: number, currencies: string[], locale: Locale): string {
  return Number.isInteger(grosze) && grosze >= 0 && grosze <= 10_000_000
    ? currencies.map((currency) => formatPrice(grosze, currency, locale)).join(' / ')
    : '—';
}

function referralPercent(value: number, locale: Locale): string {
  return Number.isInteger(value) && value >= 1 && value <= 100 ? formatPercent(value, locale) : '';
}

/**
 * "Znajomy dostanie −15% na pierwszą wizytę. Ty — 20 zł w bonusach po tej wizycie." With branches
 * in two currencies "20 zł / 20 €": the friend's branch decides.
 */
export function referralTerms(referral: Referral, currency: string, locale: Locale): string {
  const w = referralWords[locale];
  const percent = referralPercent(referral.friendPercent, locale);
  return fill(percent ? w.terms : w.termsWithoutPercent, {
    percent,
    amount: referralReward(
      referral.rewardGrosze,
      referral.currencies?.length ? referral.currencies : [currency],
      locale,
    ),
  });
}

/** The ready text for the phone's share sheet: the salon, the code, the discount and the link. */
export function referralShare(
  referral: Referral,
  salon: string,
  url: string,
  locale: Locale,
): ShareMessage {
  const code = typeof referral.code === 'string' ? referral.code.trim() : '';
  // Match referralCodeText on the server. Never promise a discount with an unusable code.
  if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/i.test(code)) {
    return url
      ? shareMessage(DICTIONARIES[locale].salon.shareText, salon, url)
      : { message: salon, title: salon, url };
  }
  const w = referralWords[locale];
  const percent = referralPercent(referral.friendPercent, locale);
  const message = fill(percent ? w.shareText : w.shareWithoutPercent, {
    salon,
    code: code.toUpperCase(),
    percent,
    url,
  });
  return { message, url, title: salon };
}

/** "12 grudnia": the day of the friend's visit, as the salon's calendar has it. */
export function referralDay(date: string, locale: Locale): string {
  return formatReferralDay(date, locale) ?? date;
}

function formatReferralDay(date: string, locale: Locale): string | null {
  const day = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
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
  let badge = w.waiting;
  if (rewarded) {
    const amount = referralReward(friend.rewardGrosze, [friend.currency ?? currency], locale);
    badge = amount === '—' ? amount : '+' + amount;
  }
  return {
    name: friend.firstName?.trim() || w.friend,
    detail: fill(rewarded ? w.visited : w.booked, {
      date: formatReferralDay(friend.date, locale) ?? '—',
    }),
    rewarded,
    badge,
  };
}
