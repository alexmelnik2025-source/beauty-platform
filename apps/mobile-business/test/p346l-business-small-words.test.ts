import { expect, it } from 'vitest';
import { gridEditCancelled } from '../src/calendarGridWords';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { businessSetupWords } from '../src/screens/businessSetupWords';
import { dayMoneyWords } from '../src/screens/dayMoneyWords';
import { visitProductsWords } from '../src/visitProductsWords';

it.each(LOCALES)('keeps standalone salon messages independent of substitutions in %s', (locale) => {
  const labels = [
    gridEditCancelled(DICTIONARIES[locale]),
    businessSetupWords[locale].invalid,
    visitProductsWords[locale],
    dayMoneyWords[locale].services,
    dayMoneyWords[locale].products,
  ];

  for (const label of labels) {
    expect(fill(label, {})).not.toMatch(/[{}]/);
    for (const count of ['', '0', '1', '2', '5', '21', '112']) {
      expect(fill(label, { count, n: count })).toBe(label);
    }
  }
});

it.each([
  ['pl', 'Usługi', 'Kosmetyki'],
  ['uk', 'Послуги', 'Косметика'],
  ['ru', 'Услуги', 'Косметика'],
  ['en', 'Services', 'Cosmetics'],
  ['sq', 'Shërbime', 'Kozmetikë'],
  ['tr', 'Hizmetler', 'Kozmetik'],
] as const)(
  'assigns the correct VAT labels to services and products in %s',
  (locale, services, products) => {
    expect(dayMoneyWords[locale]).toMatchObject({ services, products });
  },
);

it.each(LOCALES)('uses the visit dictionary for the reserved product prefix in %s', (locale) => {
  expect(visitProductsWords[locale]).toBe(DICTIONARIES[locale].visit.wantsToBuy);
});
