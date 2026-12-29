import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { SalonDay } from '../src/screens/DayReportScreens';
import type { DayMoneyData } from '../src/rateStepsApi';
import { olderReport, type ReportPerson } from '../src/dayReport';
import { byMethod, dayNetWords } from '../src/screens/dayNetWords';
import {
  counted,
  dayReportWords,
  payParts,
  servedText,
  withPercent,
} from '../src/screens/dayReportWords';

const anna: DayMoneyData['staff'][number] = {
  id: 'a',
  name: 'Anna',
  services: [{ id: 'cut', name: 'Cut', quantity: 2, amountGrosze: 20000 }],
  productsQuantity: 1,
  productsGrosze: 5000,
  tipsGrosze: 600,
  totalGrosze: 25000,
  commissionPercent: 40,
  commissionGrosze: 8700,
  monthTopUpGrosze: 700,
  productCommissionPercent: 10,
  productCommissionGrosze: 500,
  payoutGrosze: 9600,
};
const summary: DayMoneyData = {
  date: '2026-12-26',
  scope: 'location',
  staff: [anna],
  unassignedProductsGrosze: 1000,
  totalGrosze: 26000,
  ownerShareGrosze: 26000 - 9200,
  payments: [{ method: 'cash', amountGrosze: 26000 }],
};

it('takes the day of an older server apart without inventing what it does not say', () => {
  const report = olderReport(summary, null, 'PLN');
  expect(report).toMatchObject({ clients: null, services: 2, revenueGrosze: 26000, net: null });
  expect(report.revenueGrosze - report.commissionGrosze).toBe(summary.ownerShareGrosze);
  expect(report.staff[0]).toMatchObject({
    revenueGrosze: 25000,
    commissionGrosze: 9200,
    serviceCommissionGrosze: 8000,
    monthTopUpGrosze: 700,
    payoutGrosze: 9600,
    netGrosze: null,
    rows: null,
    settled: null,
  });
  expect(report.sale).toMatchObject({ revenueGrosze: 1000, quantity: null, rows: null });
  // Its bill of a specialist may hold a colleague's product: then the methods are left out.
  const bills = (paid: number) =>
    olderReport({ ...summary, payments: [{ method: 'cash', amountGrosze: paid }] }, null, 'PLN')
      .staff[0]!.payments;
  expect(bills(25000)).toEqual([{ method: 'cash', amountGrosze: 25000 }]);
  expect(bills(24000)).toEqual([]);
  expect(olderReport({ ...summary, unassignedProductsGrosze: 0 }, null, 'PLN').sale).toBeNull();
});

const pay = (change: Partial<ReportPerson>) =>
  payParts(
    {
      servicePercent: 50,
      productPercent: 10,
      serviceCommissionGrosze: 5000,
      productCommissionGrosze: 0,
      monthTopUpGrosze: 0,
      ...change,
    } as ReportPerson,
    'Доплата за месяц',
    'ru',
  );

it('writes a percent only where it alone explains the amount', () => {
  // Services alone: "Мастеру, 50%".
  expect(pay({})).toEqual({ percent: '50%', parts: [] });
  expect(withPercent('Мастеру', '50%')).toBe('Мастеру, 50%');
  expect(pay({ serviceBase: 'net' }).percent).toBe('50% от цены без VAT');
  // Services and products at different percents: each has its own.
  expect(pay({ productCommissionGrosze: 300 })).toEqual({
    percent: null,
    parts: [
      { label: 'С услуг', percent: '50%', amount: 5000 },
      { label: 'С товаров', percent: '10%', amount: 300 },
    ],
  });
  expect(pay({ productCommissionGrosze: 300, productPercent: 50 })).toEqual({
    percent: '50%',
    parts: [],
  });
  // Steps have no percent, the month's top-up is named, and mixed days say nothing.
  expect(pay({ servicePercent: null })).toEqual({ percent: null, parts: [] });
  expect(pay({ servicePercent: null, monthTopUpGrosze: 700 }).parts).toMatchObject([
    { label: 'С услуг', percent: null },
    { label: 'Доплата за месяц', amount: 700 },
  ]);
  expect(pay({ serviceBase: 'mixed' }).percent).toBeNull();
  // Nothing earned: no percent of nothing.
  expect(pay({ serviceCommissionGrosze: 0 })).toEqual({ percent: null, parts: [] });
});

it('inflects clients, services and products', () => {
  const plain = (text: string) => text.replace(/\u00a0/g, ' ');
  const served = (clients: number, services: number, locale: 'ru' | 'uk' | 'pl' | 'en') =>
    plain(servedText({ clients, services }, locale));
  expect(served(31, 40, 'ru')).toBe('31 клиент · 40 услуг');
  expect(served(9, 13, 'ru')).toBe('9 клиентов · 13 услуг');
  expect(served(2, 1, 'pl')).toBe('2 klientów · 1 usługa');
  expect(served(1, 2, 'pl')).toBe('1 klient · 2 usługi');
  expect(served(3, 5, 'uk')).toBe('3 клієнти · 5 послуг');
  expect(served(1, 2, 'en')).toBe('1 client · 2 services');
  expect(plain(servedText({ clients: null, services: 4 }, 'ru'))).toBe('4 услуги');
  expect(plain(counted(3, 'productForms', 'ru'))).toBe('3 товара');
});

it('lists cash, card and BLIK in one order whatever the amounts', () => {
  const methods = ['voucher', 'blik', 'transfer', 'card', 'cash'] as const;
  expect([...methods].sort(byMethod)).toEqual(['cash', 'card', 'blik', 'voucher', 'transfer']);
});

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({}));
it.each(LOCALES)('names the team destination and figures on the salon button in %s', (locale) => {
  const { renderToStaticMarkup } = jest.requireActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const report = { ...olderReport(summary, null, 'PLN'), clients: 1 };
  const html = renderToStaticMarkup(
    createElement(SalonDay, {
      locale,
      t: DICTIONARIES[locale],
      report,
      money: String,
      onTeam: () => {},
    }),
  );
  const button = html.match(/<[^>]*data-testid="day-top"[^>]*>/)?.[0];
  const label = button?.match(/aria-label="([^"]*)"/)?.[1];
  expect(label).toContain(dayReportWords[locale].team);
  expect(label).toContain(dayNetWords[locale].revenue);
  expect(label).toContain('26000');
  expect(label).toContain('16800');
  expect(label).toContain(servedText(report, locale));
});
