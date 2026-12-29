import { describe, expect, it } from 'vitest';
import { DICTIONARIES, fill, LOCALES, pickLocale } from '../src/i18n';
import { productVisibilityLabel } from '../src/screens/productVisibilityLabel';
import { promotionStaffCopy } from '../src/screens/promotionStaffCopy';

const expected = {
  pl: {
    everyone: 'Mistrzowie: wszyscy',
    selected: (n: number) => `Mistrzowie: wybrano ${n}`,
    hidden: 'Ukryty',
    page: 'Na stronie salonu',
    shop: 'W Sklepie',
  },
  en: {
    everyone: 'Staff: all',
    selected: (n: number) => `Staff: ${n} selected`,
    hidden: 'Hidden',
    page: 'On the salon page',
    shop: 'In the Shop',
  },
  uk: {
    everyone: 'Майстри: усі',
    selected: (n: number) => `Майстри: вибрано ${n}`,
    hidden: 'Приховано',
    page: 'На сторінці салону',
    shop: 'У магазині',
  },
  ru: {
    everyone: 'Мастера: все',
    selected: (n: number) => `Мастера: выбрано ${n}`,
    hidden: 'Скрыт',
    page: 'На странице салона',
    shop: 'В магазине',
  },
};

describe.each(LOCALES)('salon labels in %s', (locale) => {
  const staff = promotionStaffCopy[locale];
  const labels = DICTIONARIES[locale].products;
  const words = expected[locale];

  it('names the entire team without a count', () => {
    expect(staff.everyone).toBe(words.everyone);
  });

  it.each([0, 1, 2, 5, 11, 12, 13, 14, 22])('shows %i selected staff', (count) => {
    expect(fill(staff.selected, { count: String(count) })).toBe(words.selected(count));
  });

  it.each([
    [false, false, false, words.hidden],
    [false, false, true, words.hidden],
    [false, true, false, words.hidden],
    [false, true, true, words.hidden],
    [true, false, false, words.hidden],
    [true, false, true, words.hidden],
    [true, true, false, words.page],
    [true, true, true, words.shop],
  ] as const)(
    'active=%s salon=%s marketplace=%s gives %s',
    (active, inSalonShop, inMarketplace, label) => {
      expect(productVisibilityLabel({ active, inSalonShop, inMarketplace }, labels)).toBe(label);
    },
  );

  it.each([
    ['active', words.hidden],
    ['inSalonShop', words.hidden],
    ['inMarketplace', words.page],
  ] as const)('does not assume visibility when %s is missing', (key, label) => {
    const product = { active: true, inSalonShop: true, inMarketplace: true };
    Reflect.deleteProperty(product, key);
    expect(productVisibilityLabel(product, labels)).toBe(label);
  });
});

it('uses Polish labels for an unknown saved language', () => {
  const locale = pickLocale('unknown');
  expect(promotionStaffCopy[locale].everyone).toBe(expected.pl.everyone);
  expect(
    productVisibilityLabel(
      { active: true, inSalonShop: true, inMarketplace: false },
      DICTIONARIES[locale].products,
    ),
  ).toBe(expected.pl.page);
});
