import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { formatPrice } from '../src/format';
import { fill, LOCALES } from '../src/i18n';
import { acceptedText, basketParts, totalLabel } from '../src/locales/basketParts';
import { shippingSummary } from '../src/locales/shippingSummary';
import { deliveryFee } from '../src/shop';

const deliveryTotals = {
  pl: 'Razem z dostawą',
  en: 'Total with delivery',
  uk: 'Разом із доставкою',
  ru: 'Итого с доставкой',
  tr: 'Teslimat dahil toplam',
  sq: 'Gjithsej me dërgesën',
} satisfies Record<Locale, string>;

describe.each(LOCALES)('basket and shipping in %s', (locale) => {
  const words = basketParts[locale];
  const summary = shippingSummary[locale];
  const compoundOne = locale === 'ru' || locale === 'uk';
  const few = compoundOne || locale === 'pl' ? words.few : words.other;

  it.each([
    [0, words.other],
    [1, words.one],
    [2, few],
    [14, words.other],
    [101, compoundOne ? words.one : words.other],
    [112, words.other],
    [124, few],
  ] as const)('labels the total for %i salons', (count, noun) => {
    expect(totalLabel(locale, count)).toBe(`${words.total} · ${count} ${noun}`);
  });

  it('uses dedicated pickup instructions for one and two salons', () => {
    expect(acceptedText(locale, 1)).toBe(words.inOne);
    expect(acceptedText(locale, 2)).toBe(words.inTwo);
    for (const count of [0, 111, 124]) {
      expect(acceptedText(locale, count)).toBe(words.inMany.replace('{n}', String(count)));
      expect(acceptedText(locale, count).match(/\d+|[{}]/g)).toEqual([String(count)]);
    }
  });

  it.each([
    [0, 0],
    [1, 1500],
    [5, 5000],
    [12, 12000],
  ])('shows the delivered total for %i items in an unknown currency', (quantity, expected) => {
    const subtotal = quantity * 1000;
    const fee = deliveryFee({
      priceGrosze: subtotal,
      shippingPriceGrosze: quantity === 0 ? 0 : 500,
      freeShippingFromGrosze: 5000,
    });
    const price = formatPrice(subtotal + fee, 'ZZZ', locale);
    expect(price).toContain('ZZZ');
    expect(fill(summary.total, { price })).toBe(
      `${deliveryTotals[locale]} ${formatPrice(expected, 'ZZZ', locale)}`,
    );
  });

  it('distinguishes the free delivery threshold from an unavailable price', () => {
    const price = formatPrice(5000, 'ZZZ', locale);
    const threshold = fill(words.freeFrom, { price });
    expect(threshold.split(price)).toHaveLength(2);
    expect(threshold).toContain(words.free);
    expect(threshold).not.toMatch(/[{}]/);
    expect(fill(summary.total, { price: formatPrice(5000, 'unknown', locale) })).toBe(
      `${deliveryTotals[locale]} —`,
    );
  });
});
