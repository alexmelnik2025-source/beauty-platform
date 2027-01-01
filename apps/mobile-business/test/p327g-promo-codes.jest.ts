import { expect, it } from '@jest/globals';
import { LOCALES } from '../src/i18n';
import { promoDraft, promoLine, promoTerms, promoUses } from '../src/promoCodes';
import { promoWords } from '../src/promoWords';

const draft = { ...promoDraft(), code: 'LATO', value: '1' };

it('keeps the calendar day at month and year boundaries and clears an optional expiry', () => {
  for (const day of ['1999-12-31', '2000-01-01', '2000-02-29', '2030-04-30', '2030-05-01']) {
    expect(promoTerms({ ...draft, until: ` ${day} ` })).toMatchObject({
      terms: { validUntil: day },
    });
  }
  for (const until of ['', '   ']) {
    expect(promoTerms({ ...draft, until, maxUses: ' ' })).toMatchObject({
      terms: { validUntil: null, maxUses: null },
    });
  }
});

it.each([
  '2100-02-29',
  '2030-04-31',
  '2030-01-00',
  '2030-00-01',
  '2030-13-01',
  '2030-1-01',
  '2030-01-01T00:00:00Z',
])('rejects invalid or non-calendar input %s', (until) => {
  expect(promoTerms({ ...draft, until })).toEqual({ problem: 'badDate' });
});

it('checks length after composing letters and removing whitespace', () => {
  for (const code of ['', '   ', 'a b c', 'AB-C', 'a'.repeat(21)]) {
    expect(promoTerms({ ...draft, code })).toEqual({ problem: 'invalid' });
  }
  for (const [code, expected] of [
    ['z\u0307 a 12', 'ŻA12'],
    ['a'.repeat(20), 'A'.repeat(20)],
  ] as const) {
    expect(promoTerms({ ...draft, code })).toMatchObject({
      terms: { code: expected },
    });
  }
});

it('sends only the selected unit, including at the percentage endpoints', () => {
  for (const value of ['1', '100']) {
    expect(promoTerms({ ...draft, value })).toMatchObject({
      terms: { percent: Number(value), amountGrosze: null },
    });
  }
  for (const value of ['', ' ', '0', '-1', '1.0', '1,5', '1e2', '101', '10%']) {
    expect(promoTerms({ ...draft, value })).toEqual({ problem: 'badPercent' });
  }
});

it.each([
  ['0,01', 1],
  ['0.29', 29],
  ['12,5', 1250],
  ['99\u202f999,99', 9_999_999],
  ['100 000.00', 10_000_000],
] as [string, number][])(
  'converts %s to exact grosze and preserves them on edit',
  (value, amountGrosze) => {
    const result = promoTerms({ ...draft, percent: false, value, until: '2028-02-29' });
    if ('problem' in result) throw new Error(result.problem);
    expect(result.terms).toMatchObject({ percent: null, amountGrosze });
    const edit = promoDraft({
      ...result.terms,
      id: 'a',
      version: 1,
      uses: 0,
      status: 'active',
    });
    expect(edit.percent).toBe(false);
    expect(promoTerms(edit)).toEqual(result);
  },
);

it('rejects missing, malformed and out-of-range amounts without rounding', () => {
  for (const value of [
    '',
    '  ',
    '0,00',
    '-0.01',
    '0.009',
    '1,2.3',
    '1 23',
    '1e2',
    'NaN',
    '100000,01',
  ]) {
    expect(promoTerms({ ...draft, percent: false, value })).toEqual({ problem: 'badAmount' });
  }
});

const labels = {
  pl: ['Kod', 'RRRR-MM-DD', 'Użycia: 0 z 1'],
  en: ['Code', 'YYYY-MM-DD', 'Uses: 0 of 1'],
  uk: ['Код', 'РРРР-ММ-ДД', 'Використань: 0 з 1'],
  ru: ['Код', 'ГГГГ-ММ-ДД', 'Использований: 0 из 1'],
  lt: ['Kodas', 'MMMM-MM-DD', 'Panaudota: 0 iš 1'],
  de: ['Code', 'JJJJ-MM-TT', 'Nutzungen: 0 von 1'],
  fr: ['Code', 'AAAA-MM-JJ', 'Utilisations: 0 sur 1'],
  es: ['Código', 'AAAA-MM-DD', 'Usos: 0 de 1'],
  it: ['Codice', 'AAAA-MM-GG', 'Utilizzi: 0 di 1'],
  pt: ['Código', 'AAAA-MM-DD', 'Utilizações: 0 de 1'],
} as const;

it.each(Object.keys(labels) as (keyof typeof labels)[])(
  'provides nonblank copy and matching field guidance in %s',
  (locale) => {
    const words = promoWords[locale];
    const [code, date, usage] = labels[locale];
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
    expect(words.date).toBe(date);
    expect(words.badDate).toContain(date);
    expect(words.invalid).toContain('4–20');
    expect(words.badPercent).toMatch(/\b1\b.*\b100\b/);
    expect(words.badAmount).toContain(locale === 'en' ? '0.01–100 000' : '0,01–100 000');
    expect(promoUses({ uses: 0, maxUses: 1 }, locale)).toBe(usage);
    expect(
      promoLine({ code: 'LATO', discountGrosze: 1, currency: 'PLN', percent: null }, locale),
    ).toBe(`${code} LATO: −0,01 zł`);
  },
);
