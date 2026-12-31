import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { SaleDay } from '../src/screens/DayReportScreens';
import { rateStepWords } from '../src/screens/rateStepWords';
import { counted, payParts, servedText, withPercent } from '../src/screens/dayReportWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({}));

const expected = {
  pl: {
    clients: ['klientów', 'klient', 'klientów', 'klientów', 'klientów'],
    services: ['usług', 'usługa', 'usługi', 'usług', 'usługi'],
    products: ['produktów', 'produkt', 'produkty', 'produktów', 'produkty'],
    street: 'Klient z ulicy',
  },
  uk: {
    clients: ['клієнтів', 'клієнт', 'клієнти', 'клієнтів', 'клієнти'],
    services: ['послуг', 'послуга', 'послуги', 'послуг', 'послуги'],
    products: ['товарів', 'товар', 'товари', 'товарів', 'товари'],
    street: 'Покупець з вулиці',
  },
  ru: {
    clients: ['клиентов', 'клиент', 'клиента', 'клиентов', 'клиента'],
    services: ['услуг', 'услуга', 'услуги', 'услуг', 'услуги'],
    products: ['товаров', 'товар', 'товара', 'товаров', 'товара'],
    street: 'Покупатель с улицы',
  },
  en: {
    clients: ['clients', 'client', 'clients', 'clients', 'clients'],
    services: ['services', 'service', 'services', 'services', 'services'],
    products: ['products', 'product', 'products', 'products', 'products'],
    street: 'Walk-in customer',
  },
};

it.each(LOCALES)('keeps counts attached to the correct report words in %s', (locale) => {
  const words = expected[locale];
  [0, 1, 2, 5, 22].forEach((n, i) => {
    const services = `${n}\u00a0${words.services[i]}`;
    expect(servedText({ clients: n, services: n }, locale)).toBe(
      `${n}\u00a0${words.clients[i]} · ${services}`,
    );
    expect(servedText({ clients: null, services: n }, locale)).toBe(services);
    expect(counted(n, 'productForms', locale)).toBe(`${n}\u00a0${words.products[i]}`);
  });
});

it.each(LOCALES)(
  'shows a 50 grosz counter sale with empty customer and item names in %s',
  (locale) => {
    const { renderToStaticMarkup } = jest.requireActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const html = renderToStaticMarkup(
      createElement(SaleDay, {
        locale,
        t: DICTIONARIES[locale],
        money: (amount) => visitMoney(amount, 'PLN', locale, true),
        onVisit: () => {},
        sale: {
          payments: [],
          revenueGrosze: 50,
          netGrosze: null,
          vatGrosze: null,
          purchaseCostGrosze: null,
          productsWithoutCost: null,
          quantity: 4,
          rows: [
            {
              id: 'sale',
              visitId: null,
              source: 'counter',
              time: '07:30',
              customer: '',
              items: [
                { name: '', quantity: 1 },
                { name: 'Gel', quantity: 2 },
                { name: '  ', quantity: 1 },
              ],
              amountGrosze: 50,
              methods: ['cash'],
              note: null,
              paid: true,
            },
          ],
        },
      }),
    );
    expect(html).toContain('>Gel ×\u00a02<');
    expect(html).toContain(expected[locale].street);
    expect(html).toContain('0,50\u00a0zł');
  },
);

it.each(LOCALES)('labels both commissions for an unnamed specialist in %s', (locale) => {
  const { percent, parts } = payParts(
    {
      id: 'a',
      name: '',
      clients: 1,
      services: 1,
      revenueGrosze: 600,
      payments: [],
      netGrosze: null,
      vatGrosze: null,
      purchaseCostGrosze: null,
      productsWithoutCost: null,
      commissionGrosze: 100,
      serviceCommissionGrosze: 50,
      servicePercent: 50,
      productCommissionGrosze: 50,
      productPercent: 10,
      monthTopUpGrosze: 0,
      tipsGrosze: 0,
      payoutGrosze: 100,
      settled: null,
      settledAt: null,
      rows: null,
    },
    rateStepWords[locale].topUp,
    locale,
  );
  const labels = {
    pl: ['Z usług, 50%', 'Z produktów, 10%'],
    uk: ['З послуг, 50%', 'З товарів, 10%'],
    ru: ['С услуг, 50%', 'С товаров, 10%'],
    en: ['From services, 50%', 'From products, 10%'],
  };
  expect(percent).toBeNull();
  expect(parts.map((part) => withPercent(part.label, part.percent))).toEqual(labels[locale]);
  expect(parts.map((part) => part.amount)).toEqual([50, 50]);
});
