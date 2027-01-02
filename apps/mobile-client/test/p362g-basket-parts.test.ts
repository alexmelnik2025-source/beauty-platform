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
  lt: 'Iš viso su pristatymu',
  de: 'Gesamt mit Lieferung',
  fr: 'Total avec livraison',
  es: 'Total con envío',
  it: 'Totale con consegna',
  pt: 'Total com entrega',
  lv: 'Kopā ar piegādi',
  et: 'Kokku koos tarnega',
  cs: 'Celkem s doručením',
  sk: 'Spolu s doručením',
  nl: 'Totaal met bezorging',
  ro: 'Total cu livrare',
  bg: 'Общо с доставка',
  hr: 'Ukupno s dostavom',
  sl: 'Skupaj z dostavo',
  da: 'I alt med levering',
  sv: 'Totalt med leverans',
  fi: 'Yhteensä toimituksineen',
  el: 'Σύνολο με παράδοση',
  hu: 'Összesen szállítással:',
} satisfies Record<Locale, string>;

type Form = 'one' | 'few' | 'other';
// Expected forms for 0, 1, 2, 14, 101, 112 and 124 salons.
const counts = [0, 1, 2, 14, 101, 112, 124] as const;
const simple: Form[] = ['other', 'one', 'other', 'other', 'other', 'other', 'other'];
const eastern: Form[] = ['other', 'one', 'few', 'other', 'one', 'other', 'few'];
const czech: Form[] = ['other', 'one', 'few', 'other', 'other', 'other', 'other'];
const forms: Partial<Record<Locale, Form[]>> = {
  pl: ['other', 'one', 'few', 'other', 'other', 'other', 'few'],
  uk: eastern,
  ru: eastern,
  lt: eastern,
  hr: eastern,
  cs: czech,
  sk: czech,
  sl: ['other', 'one', 'few', 'other', 'one', 'other', 'other'],
  ro: ['few', 'one', 'few', 'few', 'few', 'few', 'other'],
  lv: ['other', 'one', 'other', 'other', 'one', 'other', 'other'],
  fr: ['one', 'one', 'other', 'other', 'other', 'other', 'other'],
};

describe.each(LOCALES)('basket and shipping in %s', (locale) => {
  const words = basketParts[locale];
  const summary = shippingSummary[locale];

  it.each(counts.map((count, index) => [count, (forms[locale] ?? simple)[index]!] as const))(
    'labels the total for %i salons',
    (count, form) => {
      const noun = form === 'few' ? (words.few ?? words.other) : words[form];
      expect(totalLabel(locale, count)).toBe(`${words.total} · ${count} ${noun}`);
    },
  );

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
    // Lithuanian: the word agrees with the noun, "Pristatymas nemokamas" against "nemokamai".
    expect(threshold).toContain(locale === 'lt' ? 'nemokamas' : words.free);
    expect(threshold).not.toMatch(/[{}]/);
    expect(fill(summary.total, { price: formatPrice(5000, 'unknown', locale) })).toBe(
      `${deliveryTotals[locale]} —`,
    );
  });
});
