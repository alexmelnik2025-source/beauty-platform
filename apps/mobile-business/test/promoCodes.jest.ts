import { expect, it } from '@jest/globals';
import { promoDraft, promoLine, promoMoney, promoTerms } from '../src/promoCodes';
import { LOCALES } from '../src/i18n';
import { promoWords } from '../src/promoWords';

it('normalizes code, validates both units and preserves the exact selected services and day', () => {
  const draft = { ...promoDraft(), code: ' z ima 20 ', value: '100' };
  expect(promoTerms(draft)).toEqual({
    terms: { code: 'ZIMA20', percent: 100, amountGrosze: null, serviceIds: [], validUntil: null },
  });
  expect(
    promoTerms({
      ...draft,
      code: ' зи ма 20 ',
      percent: false,
      value: '25,21',
      until: '2028-02-29',
      serviceIds: ['combo'],
    }),
  ).toEqual({
    terms: {
      code: 'ЗИМА20',
      percent: null,
      amountGrosze: 2521,
      validUntil: '2028-02-29',
      serviceIds: ['combo'],
    },
  });
  for (const code of ['xyz', '123456789012345678901', 'abc+'])
    expect(promoTerms({ ...draft, code })).toEqual({ problem: 'invalid' });
  for (const value of ['0', '101', '0.5'])
    expect(promoTerms({ ...draft, value })).toEqual({ problem: 'badPercent' });
  expect(promoTerms({ ...draft, percent: false, value: '0' })).toEqual({ problem: 'badAmount' });
  expect(promoTerms({ ...draft, until: '2027-02-29' })).toEqual({ problem: 'badDate' });
});

it('formats the saved service amount on every salon phone locale', () => {
  const saved = { code: 'ZIMA20', discountGrosze: 3000, currency: 'PLN', percent: 20 };
  expect(promoLine(saved, 'pl')).toBe('Kod ZIMA20: −30 zł');
  for (const locale of LOCALES) {
    expect(Object.keys(promoWords[locale])).toEqual(Object.keys(promoWords.pl));
    expect(promoLine(saved, locale)).toBe(promoWords[locale].code + ' ZIMA20: −30 zł');
  }
});

it('writes cents with two digits and whole amounts without them', () => {
  expect(promoMoney(3050, 'PLN', 'ru')).toBe('30,50 zł');
  expect(promoMoney(3000, 'PLN', 'ru')).toBe('30 zł');
});
