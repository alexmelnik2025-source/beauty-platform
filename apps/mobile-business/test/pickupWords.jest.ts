import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pickupDesk, pickupLabel, pickupWords } from '../src/pickupWords';

const labels = {
  pl: 'Odbiór',
  en: 'Pickup',
  uk: 'Самовивіз',
  ru: 'Самовывоз',
  tr: 'Teslim alma',
  sq: 'Tërheqja',
  lt: 'Atsiėmimas',
  de: 'Abholung',
  fr: 'Retrait',
  es: 'Recogida',
  it: 'Ritiro',
  pt: 'Levantamento',
};

it.each([...LOCALES, 'tr' as const, 'sq' as const])(
  'provides pickup and desk instructions in %s',
  (locale) => {
    const words = pickupWords[locale];
    const desk = pickupDesk[locale];
    expect(words.label).toMatch(/\S/);
    for (const text of [words.hand, words.payment, desk.ready, desk.code, desk.missing]) {
      expect(text).toMatch(/\S/);
    }
  },
);

it.each(Object.keys(labels) as (keyof typeof labels)[])('names the pickup in %s', (locale) => {
  expect(pickupWords[locale].label).toBe(labels[locale]);
});

it.each(LOCALES)('selects the pickup label for %s', (locale) => {
  expect(pickupLabel(DICTIONARIES[locale])).toBe(pickupWords[locale].label);
});

it('defaults to Polish for an unregistered dictionary', () => {
  expect(pickupLabel({ ...DICTIONARIES.en })).toBe(labels.pl);
});
