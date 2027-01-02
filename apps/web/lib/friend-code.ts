import type { promoWords } from './i18n/promoWords';
import { formatPrice } from './time';
import type { PromoQuote } from './types';

export type PromoWords = Record<keyof (typeof promoWords)['pl'], string>;

/**
 * "Refer a friend": the code in a friend's link (?ref=ANNA7K2M). The same check as in
 * apps/mobile-client/src/referral.ts (a test compares them); who the code belongs to is never said.
 */
export function friendCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim() : '';
  // Checked before the upper case: "ſ" would otherwise pass as an "S".
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/i.test(code) ? code.toUpperCase() : '';
}

const reasons = {
  PROMO_NOT_FOUND: 'notFound',
  PROMO_EXPIRED: 'expired',
  PROMO_USED: 'used',
  PROMO_USED_UP: 'usedUp',
  PROMO_FIRST_VISIT_ONLY: 'firstVisitOnly',
  PROMO_OWN_CODE: 'ownCode',
  PROMO_NOT_FOR_SERVICE: 'notForService',
  PROMO_BETTER_DISCOUNT: 'betterDiscount',
} as const;

/** Why the code was not accepted, in the client's words; undefined: something else went wrong. */
export function promoProblem(error: string | undefined, words: PromoWords): string | undefined {
  const reason = reasons[error as keyof typeof reasons];
  return reason && words[reason];
}

/** "−20% na usługę: −30 zł"; without the percentage when it is not what was taken. */
export function promoDiscount(
  promo: Pick<PromoQuote, 'percent' | 'discountGrosze' | 'currency' | 'priceGrosze'>,
  words: PromoWords,
  tag: string,
): string {
  const { percent, discountGrosze } = promo;
  const amount = formatPrice(discountGrosze, promo.currency, tag);
  return percent && Math.floor((promo.priceGrosze * percent) / 100) === discountGrosze
    ? words.percentDiscount
        .replace(
          '{percent}',
          new Intl.NumberFormat(tag, { style: 'percent' }).format(percent / 100),
        )
        .replace('{amount}', amount)
    : words.discount.replace('{amount}', amount);
}
