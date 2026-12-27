import { expect, it } from '@jest/globals';
import { promoDraft, promoLine, promoMoney, promoTerms, promoUses } from '../src/promoCodes';
import { LOCALES } from '../src/i18n';
import { promoWords } from '../src/promoWords';

/** A new code: once per client, as codes always worked, and no other limit. */
const plain = { firstVisitOnly: false, oncePerClient: true, maxUses: null };
const saved = {
  id: 'a',
  version: 1,
  code: 'START',
  percent: 10,
  amountGrosze: null,
  serviceIds: [],
  validUntil: null,
  uses: 12,
  status: 'active' as const,
  ...plain,
};

it('normalizes code, validates both units and preserves the exact selected services and day', () => {
  const draft = { ...promoDraft(), code: ' z ima 20 ', value: '100' };
  expect(promoTerms(draft)).toEqual({
    terms: {
      code: 'ZIMA20',
      percent: 100,
      amountGrosze: null,
      serviceIds: [],
      validUntil: null,
      ...plain,
    },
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
      ...plain,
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

it('sends the first-visit and once-per-client switches and the total limit as chosen', () => {
  const draft = { ...promoDraft(), code: 'START', value: '10' };
  expect(draft).toMatchObject({ firstVisitOnly: false, oncePerClient: true, maxUses: '' });
  const terms = (fields: Partial<typeof draft>) => {
    const result = promoTerms({ ...draft, ...fields });
    return 'terms' in result ? result.terms : result.problem;
  };
  expect(terms({})).toMatchObject(plain);
  expect(terms({ firstVisitOnly: true, oncePerClient: false, maxUses: ' 50 ' })).toMatchObject({
    firstVisitOnly: true,
    oncePerClient: false,
    maxUses: 50,
  });
  expect(terms({ maxUses: '1' })).toMatchObject({ maxUses: 1 });
  expect(terms({ maxUses: '1000000' })).toMatchObject({ maxUses: 1_000_000 });
  // Empty means no limit; anything that is not a whole number from 1 is refused at the field.
  expect(terms({ maxUses: '   ' })).toMatchObject({ maxUses: null });
  for (const maxUses of ['0', '-1', '1,5', '2.5', 'dużo', '1000001', '1e3'])
    expect(terms({ maxUses })).toBe('badLimit');
});

it('opens a saved code with its settings and keeps them when nothing is touched', () => {
  const limited = { ...saved, firstVisitOnly: true, oncePerClient: false, maxUses: 50 };
  const draft = promoDraft(limited);
  expect(draft).toMatchObject({ firstVisitOnly: true, oncePerClient: false, maxUses: '50' });
  expect(promoTerms(draft)).toMatchObject({
    terms: { firstVisitOnly: true, oncePerClient: false, maxUses: 50 },
  });
  expect(promoDraft(saved)).toMatchObject({ ...plain, maxUses: '' });
});

it('shows how many times a code was used, and of how many when it has a limit', () => {
  expect(promoUses(saved, 'pl')).toBe('Użycia: 12');
  expect(promoUses({ uses: 12, maxUses: 50 }, 'pl')).toBe('Użycia: 12 z 50');
  expect(promoUses({ uses: 12, maxUses: 50 }, 'en')).toBe('Uses: 12 of 50');
  expect(promoUses({ uses: 12, maxUses: 50 }, 'uk')).toBe('Використань: 12 з 50');
  expect(promoUses({ uses: 12, maxUses: 50 }, 'ru')).toBe('Использований: 12 из 50');
  // Lowered below what is already used: the numbers are shown as they are.
  expect(promoUses({ uses: 3, maxUses: 1 }, 'pl')).toBe('Użycia: 3 z 1');
});
