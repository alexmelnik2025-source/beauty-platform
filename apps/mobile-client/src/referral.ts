import type { ClientLoyaltyCard, Locale } from './api';
import { formatPercent, formatPrice, salonTag } from './format';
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

/** A friend's personal code as the server makes it (referralCodeText), or '' when it is not one. */
export function friendCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim() : '';
  // Checked before the upper case: "ſ" would otherwise pass as an "S".
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/i.test(code) ? code.toUpperCase() : '';
}

/** The salon's booking link that fills the code in by itself. It has the code only, never a name. */
export function referralLink(url: string, code: string): string {
  const valid = friendCode(code);
  return url && valid ? `${url}${url.includes('?') ? '&' : '?'}ref=${valid}` : url;
}

/** The ready text for the phone's share sheet: the salon, the code, the discount and the link. */
export function referralShare(
  referral: Referral,
  salon: string,
  url: string,
  locale: Locale,
): ShareMessage {
  const code = friendCode(referral.code);
  // Never promise a discount with an unusable code.
  if (!code) {
    return url
      ? shareMessage(DICTIONARIES[locale].salon.shareText, salon, url)
      : { message: salon, title: salon, url };
  }
  const w = referralWords[locale];
  const percent = referralPercent(referral.friendPercent, locale);
  const message = fill(percent ? w.shareText : w.shareWithoutPercent, {
    salon,
    code,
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
  return new Intl.DateTimeFormat(salonTag(locale), {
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
