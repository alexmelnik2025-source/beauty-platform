import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { bonusMoney } from '../src/bonus';
import { formatMoment, servicePriceText } from '../src/format';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pluralForm } from '../src/plural';
import { PaidFromWallet } from '../src/screens/VisitPayment';
import { walletWords } from '../src/screens/walletWords';
import { marketPrice } from '../src/shop';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const spaces = (value: string) => value.replace(/\s/g, ' ');

const july = {
  pl: '14 lipca',
  uk: '14 липня о',
  ru: '14 июля в',
  en: '14 July at',
  tr: '14 Temmuz',
  sq: '14 korrik në',
  lt: 'liepos 14 d.',
  de: '14. Juli um',
  fr: '14 juillet à',
  es: '14 de julio a las',
  it: '14 luglio alle ore',
  pt: '14 de julho às',
  lv: '14. jūlijs',
  et: '14. juuli, kell',
  cs: '14. července v',
  sk: '14. júla o',
  nl: '14 juli om',
  ro: '14 iulie la',
  bg: '14 юли в',
  hr: '14. srpnja u',
  sl: '14. julij ob',
  da: '14. juli kl.',
  sv: '14 juli kl.',
  fi: '14. heinäkuuta klo',
  el: '14 Ιουλίου στις',
  hu: 'július 14.',
};

describe.each(LOCALES)('client formats in %s', (locale) => {
  const million = ['tr', 'de', 'es', 'it', 'nl', 'ro', 'hr', 'sl', 'da', 'el'].includes(locale)
    ? '1.000.000'
    : locale === 'en'
      ? '1,000,000'
      : '1 000 000';
  const decimal = locale === 'en' ? '.' : ',';
  const euro = (number: string) =>
    locale === 'nl' ? '€ ' + number : number + (['ro', 'hu'].includes(locale) ? ' EUR' : ' €');
  const minus = ['lt', 'et', 'hr', 'sl', 'sv', 'fi'].includes(locale) ? '−' : '-';

  it('distinguishes salon midnight from noon on the same summer day', () => {
    const times = ['2028-07-13T22:05:00Z', '2028-07-14T10:05:00Z'].map((iso) =>
      spaces(formatMoment(iso, 'Europe/Warsaw', locale)),
    );
    const clocks: Record<string, string[]> = {
      sq: ['12:05 p.d.', '12:05 m.d.'],
      el: ['12:05 π.μ.', '12:05 μ.μ.'],
      da: ['00.05', '12.05'],
      fi: ['00.05', '12.05'],
    };
    const clock = clocks[locale] ?? ['00:05', '12:05'];
    expect(times).toEqual(clock.map((time) => july[locale] + ' ' + time));
  });

  it('shows the lower bound with the currency code and keeps fixed PLN prices Polish', () => {
    const template = DICTIONARIES[locale].book.priceFrom;
    const service = { priceFromGrosze: 100_000_001, priceToGrosze: 100_000_002 };
    const number = million + decimal + '01';
    const price = ['en', 'tr', 'nl'].includes(locale) ? 'EUR ' + number : number + ' EUR';
    expect(spaces(servicePriceText(service, 'EUR', locale, template))).toBe(
      spaces(template.replace('{price}', price)),
    );
    const fixed = { priceFromGrosze: 100_000_000, priceToGrosze: 100_000_000 };
    expect(spaces(servicePriceText(fixed, 'PLN', locale, template))).toBe(
      spaces(template.replace('{price}', '1 000 000 zł')),
    );
  });

  it('keeps the Market scale when switching between whole and fractional offers', () => {
    // The Market always writes the sign after the number.
    const euro = (number: string) => `${number} €`;
    const offer = (amount: number, currencyPrecision: number) =>
      spaces(
        marketPrice(amount, 'EUR', locale, {
          currency: 'EUR',
          defaultLanguage: 'en',
          currencyPrecision,
        }),
      );
    expect(offer(100_000_001, 2)).toBe(euro(million + decimal + '01'));
    expect(offer(1_000_000, 0)).toBe(euro(million));
    expect(offer(1, 3)).toBe(euro('0' + decimal + '001'));
    expect(offer(0, 2)).toBe(euro('0'));
    expect(offer(-1, 2)).toBe(euro(minus + '0' + decimal + '01'));
  });

  it('signs ledger amounts in major units only after rounding to grosze', () => {
    expect(
      [-0.01, -0.004, 0.004, 0.01, 1_000_000].map((n) => spaces(bonusMoney(n, locale, true))),
    ).toEqual(['-0,01 zł', '0 zł', '0 zł', '+0,01 zł', '+1 000 000 zł']);
  });

  it('shows both bonus directions and the exhausted voucher balance in minor units', () => {
    const payment = {
      bonusGrosze: 1,
      earnedBonusGrosze: 101,
      vouchers: [{ id: 'gift', amountGrosze: 100_000_000, balanceGrosze: 0 }],
    };
    const html = renderToStaticMarkup(
      createElement(PaidFromWallet, { payment, locale, currency: 'PLN' }),
    );
    const text = spaces(html.replace(/<[^>]+>/g, ''));
    expect(text).toContain('−0,01 zł');
    expect(text).toContain('+1,01 zł');
    const words = walletWords[locale];
    expect(text).toContain(spaces(words.visitVoucher.replace('{amount}', '1 000 000 zł')));
    expect(text).toContain(spaces(words.visitVoucherLeft.replace('{amount}', '0 zł')));
  });

  it('handles signed counts across the teen exception and fractional counts', () => {
    const counts = [-1, -111, -114, -121, -124, -1.5];
    const expected = {
      pl: ['one', 'many', 'many', 'many', 'few', 'other'],
      east: ['one', 'many', 'many', 'one', 'few', 'other'],
      lt: ['one', 'other', 'other', 'one', 'few', 'many'],
      fr: ['one', 'other', 'other', 'other', 'other', 'one'],
      cs: ['one', 'other', 'other', 'other', 'other', 'many'],
      hr: ['one', 'other', 'other', 'one', 'few', 'other'],
      ro: ['one', 'few', 'few', 'other', 'other', 'few'],
      sl: ['one', 'other', 'other', 'other', 'other', 'few'],
      da: ['one', 'other', 'other', 'other', 'other', 'one'],
      lv: ['one', 'other', 'other', 'one', 'other', 'other'],
      simple: ['one', 'other', 'other', 'other', 'other', 'other'],
    };
    const rule = locale === 'uk' || locale === 'ru' ? 'east' : locale === 'sk' ? 'cs' : locale;
    expect(counts.map((n) => pluralForm(locale, n))).toEqual(
      rule in expected ? expected[rule as keyof typeof expected] : expected.simple,
    );
  });
});
