import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { olderReport, type ReportPerson, type ReportSale } from '../src/dayReport';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { PersonDay, SalonDay, TeamDay } from '../src/screens/DayReportScreens';
import { dayReportWords } from '../src/screens/dayReportWords';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('react-native-safe-area-context', () => ({}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const empty = olderReport(
  {
    date: '2026-12-31',
    scope: 'location',
    staff: [],
    payments: [],
    totalGrosze: 0,
    ownerShareGrosze: 0,
  },
  null,
  'PLN',
);
const person: Partial<ReportPerson> = {
  id: 'a',
  name: 'Ana',
  services: 1,
  revenueGrosze: 500,
  commissionGrosze: 100,
  payments: [],
};
const sale: Partial<ReportSale> = { revenueGrosze: 500, payments: [] };
it.each(LOCALES)('does not invent a settlement, product count or net amount in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const shared = { locale, t, money: (n: number) => (Number.isFinite(n) ? String(n) : '—') };
  const team = renderToStaticMarkup(
    createElement(TeamDay, {
      ...shared,
      report: { ...empty, staff: [person as ReportPerson], sale: sale as ReportSale },
      onPerson: () => {},
      onSale: () => {},
    }),
  );
  expect(team).not.toContain('undefined');
  expect(team).not.toContain(t.accounting.pending);
  const details = renderToStaticMarkup(
    createElement(PersonDay, {
      ...shared,
      person: person as ReportPerson,
      own: false,
      onVisit: () => {},
    }),
  );
  expect(details).toContain(dayReportWords[locale].keeps);
  expect(details).toContain('aria-label="400"');
  expect(details).not.toContain('VAT');
});

it('keeps known clients and amounts without announcing missing services', () => {
  const report = {
    ...empty,
    clients: 2,
    revenueGrosze: 550,
    services: undefined,
  } as unknown as typeof empty;
  const html = renderToStaticMarkup(
    createElement(SalonDay, {
      report,
      locale: 'en',
      t: DICTIONARIES.en,
      money: String,
      onTeam: () => {},
    }),
  );
  const label = html.match(/<button[^>]*day-top[^>]*>/)?.[0];
  expect(label).toContain('550');
  expect(label).toContain('2\u00a0clients');
  expect(html).not.toMatch(/undefined|NaN/);
});
