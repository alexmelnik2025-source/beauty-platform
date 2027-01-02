import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi, type VisitProductSales } from '../src/api';
import { readVisitDue } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { BillSales } from '../src/screens/BillSales';
import { saleProductsWords } from '../src/screens/saleProductsWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function sale(unitPriceGrosze: number, quantity = 1) {
  return {
    id: 'sale',
    productId: 'oil',
    name: 'Olejek',
    quantity,
    unitPriceGrosze,
    totalGrosze: unitPriceGrosze * quantity,
  };
}

function bill(sales: VisitProductSales['sales'], onSell?: () => void) {
  return renderToStaticMarkup(
    createElement(BillSales, {
      api: new BusinessApi('https://example.test', { get: async () => null, set: async () => {} }),
      t: DICTIONARIES.pl,
      locale: 'pl',
      salon: {
        orgId: 'org',
        orgName: 'Studio',
        locationId: 'loc',
        locationName: 'Salon',
        city: '',
        role: 'owner',
        currency: 'PLN',
      },
      sales,
      cardId: () => null,
      disabled: false,
      onSell,
    }),
  );
}

it('offers the first sale only when allowed and shows no placeholder amount', () => {
  const empty = bill([], jest.fn());
  expect(empty).not.toContain('data-testid="bill-sale"');
  expect(empty).not.toContain('zł');
  expect(empty).toContain(`aria-label="${saleProductsWords.pl.sale}"`);
  expect(bill([])).not.toContain(saleProductsWords.pl.sale);
});

it.each<[number, string]>([
  [0, '0'],
  [999, '9,99'],
  [1000, '10'],
  [1001, '10,01'],
  [1010, '10,10'],
  [2_147_483_647, '21\u00a0474\u00a0836,47'],
])('shows and announces %i grosze without losing precision', (price, expected) => {
  const html = bill([sale(price)]);
  const amount = expected + '\u00a0zł';
  expect(html).toContain(`>${amount}<`);
  expect(html).toContain(`aria-label="Olejek · ${amount}"`);
});

it('keeps the product line intact when an old discount exceeds the entire bill by one grosz', () => {
  const oil = sale(335, 3);
  expect(
    readVisitDue({ priceGrosze: 1000, productsGrosze: oil.totalGrosze, discountGrosze: 2006 }),
  ).toBe(0);
  const html = bill([oil]);
  expect(html).toContain('>10,05\u00a0zł<');
  expect(html).toContain('aria-label="Olejek ×\u00a03 · 10,05\u00a0zł"');
});
