import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { Calendar, SalonReport } from '../src/api';
import { overview } from '../src/dayOverview';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { reportMoney } from '../src/reports';
import { ReportOverview } from '../src/screens/ReportOverview';

Object.assign(globalThis, { __DEV__: false });
jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const date = '2026-12-08';
const appointment = {
  date,
  status: 'completed',
  priceGrosze: 12345,
  staff: { id: 'me' },
  customer: { id: 'a', name: null, phone: null },
};
it('excludes cancellations, counts clients by ID and limits earnings to the signed-in specialist', () => {
  const cancelled = { ...appointment, status: 'cancelled', paidAt: date };
  const zero = { visits: 0, arrived: 0, clients: 0, expected: 0, earned: 0 };
  expect(overview([], date, true)).toEqual(zero);
  const visits = [
    appointment,
    { ...appointment, customer: null },
    {
      ...appointment,
      staff: { id: 'other' },
      customer: { id: 'b', name: 'Aleksandra'.repeat(15), phone: null },
    },
    cancelled,
  ] as Calendar['appointments'];
  expect(
    overview(
      visits.filter((visit) => visit.status === 'cancelled'),
      date,
      true,
    ),
  ).toEqual(zero);
  expect(overview(visits, date, true, 'me')).toEqual({
    visits: 3,
    clients: 2,
    arrived: 3,
    expected: 24690,
    earned: 24690,
  });
  expect(overview(visits, date, true, null)).toMatchObject({ expected: null, earned: null });
});

it.each(LOCALES)('labels personal totals and skips a missing chart in %s', (locale) => {
  const r = DICTIONARIES[locale].reports;
  const money = reportMoney('PLN', locale);
  const report = {
    scope: 'own',
    totals: { revenueGrosze: 1234567891 },
    products: { totalGrosze: 0 },
    ownerEarningsGrosze: 772200,
    payouts: [],
    series: [],
    servicesRanking: { best: [], worst: [], unsold: [] },
  } as unknown as SalonReport;
  const html = render(createElement(ReportOverview, { r, locale, money, report }));
  expect(html).toContain(r.turnover + ' · ' + money(1234567891));
  expect(html).toContain(r.ownPayout + ' · ' + money(0));
  expect(html).not.toContain(r.ownerEarnings);
  expect(html).not.toContain(money(772200));
  expect(html).not.toContain(r.chartDays);
  expect(html).toContain(r.noSales);
  expect(html).not.toMatch(/undefined|NaN|\{\w+\}/);
});
