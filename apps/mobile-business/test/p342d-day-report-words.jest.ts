import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import type { Locale } from '../src/api';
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
  lt: {
    clients: ['klientų', 'klientas', 'klientai', 'klientai', 'klientai'],
    services: ['paslaugų', 'paslauga', 'paslaugos', 'paslaugos', 'paslaugos'],
    products: ['prekių', 'prekė', 'prekės', 'prekės', 'prekės'],
    street: 'Klientas iš gatvės',
  },
  de: {
    clients: ['Kunden', 'Kunde', 'Kunden', 'Kunden', 'Kunden'],
    services: ['Leistungen', 'Leistung', 'Leistungen', 'Leistungen', 'Leistungen'],
    products: ['Produkte', 'Produkt', 'Produkte', 'Produkte', 'Produkte'],
    street: 'Laufkunde',
  },
  fr: {
    clients: ['client', 'client', 'clients', 'clients', 'clients'],
    services: ['prestation', 'prestation', 'prestations', 'prestations', 'prestations'],
    products: ['produit', 'produit', 'produits', 'produits', 'produits'],
    street: 'Client de passage',
  },
  es: {
    clients: ['clientes', 'cliente', 'clientes', 'clientes', 'clientes'],
    services: ['servicios', 'servicio', 'servicios', 'servicios', 'servicios'],
    products: ['productos', 'producto', 'productos', 'productos', 'productos'],
    street: 'Cliente de paso',
  },
  it: {
    clients: ['clienti', 'cliente', 'clienti', 'clienti', 'clienti'],
    services: ['servizi', 'servizio', 'servizi', 'servizi', 'servizi'],
    products: ['prodotti', 'prodotto', 'prodotti', 'prodotti', 'prodotti'],
    street: 'Cliente di passaggio',
  },
  pt: {
    clients: ['clientes', 'cliente', 'clientes', 'clientes', 'clientes'],
    services: ['serviços', 'serviço', 'serviços', 'serviços', 'serviços'],
    products: ['produtos', 'produto', 'produtos', 'produtos', 'produtos'],
    street: 'Cliente de passagem',
  },
};

it.each(Object.keys(expected) as (keyof typeof expected)[])(
  'keeps counts attached to the correct report words in %s',
  (locale) => {
    const words = expected[locale];
    [0, 1, 2, 5, 22].forEach((n, i) => {
      const services = `${n}\u00a0${words.services[i]}`;
      expect(servedText({ clients: n, services: n }, locale)).toBe(
        `${n}\u00a0${words.clients[i]} · ${services}`,
      );
      expect(servedText({ clients: null, services: n }, locale)).toBe(services);
      expect(counted(n, 'productForms', locale)).toBe(`${n}\u00a0${words.products[i]}`);
    });
  },
);

function saleHtml(locale: Locale) {
  const { renderToStaticMarkup } = jest.requireActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  return renderToStaticMarkup(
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
}

it.each(LOCALES)(
  'shows a 50 grosz counter sale with empty customer and item names in %s',
  (locale) => {
    const html = saleHtml(locale);
    expect(html).toContain('>Gel ×\u00a02<');
    expect(html).toContain('0,50\u00a0zł');
  },
);

it.each(Object.keys(expected) as (keyof typeof expected)[])(
  'names a counter sale without a customer in %s',
  (locale) => {
    expect(saleHtml(locale)).toContain(expected[locale].street);
  },
);

const commissions = {
  pl: ['Z usług, 50%', 'Z produktów, 10%'],
  uk: ['З послуг, 50%', 'З товарів, 10%'],
  ru: ['С услуг, 50%', 'С товаров, 10%'],
  en: ['From services, 50%', 'From products, 10%'],
  lt: ['Iš paslaugų, 50%', 'Iš prekių, 10%'],
  de: ['Aus Leistungen, 50%', 'Aus Produkten, 10%'],
  fr: ['Des prestations, 50%', 'Des produits, 10%'],
  es: ['De servicios, 50%', 'De productos, 10%'],
  it: ['Dai servizi, 50%', 'Dai prodotti, 10%'],
  pt: ['De serviços, 50%', 'De produtos, 10%'],
};

it.each(Object.keys(commissions) as (keyof typeof commissions)[])(
  'labels both commissions for an unnamed specialist in %s',
  (locale) => {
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
    expect(percent).toBeNull();
    expect(parts.map((part) => withPercent(part.label, part.percent))).toEqual(commissions[locale]);
    expect(parts.map((part) => part.amount)).toEqual([50, 50]);
  },
);
