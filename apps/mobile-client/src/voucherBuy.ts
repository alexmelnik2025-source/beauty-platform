import type { ClientVoucher, Locale, PublicLocation } from './api';
import { formatPrice, LOCALE_TAGS } from './format';
import { fill } from './i18n';
import { buyWords } from './screens/voucher/buyWords';
import { usCardWords } from './screens/voucher/usCardWords';
import type { ShareMessage } from './share';
import { compactVoucherCode } from './voucherCode';

/** The parts of buying a gift voucher that need no screen. */

export type VoucherOffer = NonNullable<PublicLocation['voucherOffer']>;
export type VoucherSalon = { slug: string; name: string; currency: string; offer: VoucherOffer };

/** "27.12.2027": a day in the salon's own time, whatever the phone's zone. */
export function voucherDay(date: string, locale: Locale): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return '—';
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(day);
}

/** A typed amount in hundredths; null = not a whole amount the salon sells. */
export function typedAmount(input: string, offer: VoucherOffer | null | undefined): number | null {
  if (!offer) return null;
  const value = input.trim();
  // Only thousands separators may join digits in a purchase amount.
  if (!/^(?:\d{1,7}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,2})$/.test(value)) return null;
  const digits = value.replace(/\s/g, '');
  if (digits.length > 7) return null;
  const amount = Number(digits) * 100;
  if (amount === 0) return null;
  const offered = Array.isArray(offer.presetsGrosze) && offer.presetsGrosze.includes(amount);
  const inRange =
    Number.isSafeInteger(offer.minGrosze) &&
    offer.minGrosze >= 0 &&
    Number.isSafeInteger(offer.maxGrosze) &&
    amount >= offer.minGrosze &&
    amount <= offer.maxGrosze;
  return offered || inRange ? amount : null;
}

/** "JQXV KCDZ" */
export const spacedCode = (code: string) =>
  compactVoucherCode(code)?.replace(/(.{4})(?=.)/g, '$1 ') ?? code;

/** USA: the same words, with "No expiration" in place of ", valid until {date}". */
const shareWithoutEnd = (locale: Locale) =>
  buyWords[locale].shareCode.replace(
    /, [^.]*\{date\}[^.]*\./,
    `. ${usCardWords[locale].noExpiration}.`,
  );

/** What the person who gets the gift reads in the message. */
export function voucherShare(voucher: ClientVoucher, locale: Locale): ShareMessage {
  const words = buyWords[locale];
  const { gift } = voucher;
  const amount =
    Number.isSafeInteger(voucher.amountGrosze) && voucher.amountGrosze > 0
      ? formatPrice(voucher.amountGrosze, voucher.currency, locale)
      : '—';
  const lines = [
    `${words.gift} ${amount} · ${voucher.salonName}`,
    gift && fill(words.forName, { name: gift.to }),
    gift?.message,
    gift?.from && fill(words.fromName, { name: gift.from }),
    fill(voucher.neverExpires ? shareWithoutEnd(locale) : words.shareCode, {
      code: spacedCode(voucher.code),
      date: voucher.validUntil ? voucherDay(voucher.validUntil, locale) : '—',
    }),
  ];
  return { message: lines.filter(Boolean).join('\n'), url: '', title: words.gift };
}
