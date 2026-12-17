import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { statementLabels } from '../src/screens/myStatementLabels';
import { ReportsScreen } from '../src/screens/ReportsScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));

it.each(LOCALES)('keeps the staff statement after the report period controls in %s', (locale) => {
  const { renderToStaticMarkup } = jest.requireActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const t = DICTIONARIES[locale];
  const html = renderToStaticMarkup(
    createElement(ReportsScreen, {
      api: new BusinessApi('', { get: async () => null, set: async () => {} }),
      salon: {
        orgId: 'org',
        locationId: 'loc',
        role: 'staff',
        currency: 'PLN',
        city: '',
        locationName: 'Salon',
        orgName: 'Org',
      },
      today: '2026-12-08',
      locale,
      t,
      timeZone: 'Europe/Warsaw',
      onBack: jest.fn(),
    }),
  );
  expect(html).toContain('aria-expanded="false"');
  const statement = html.indexOf(statementLabels[locale].title);
  expect(statement).toBeGreaterThan(-1);
  for (const label of [
    t.reports.today,
    t.reports.month,
    t.reports.year,
    t.reports.custom,
    t.reports.lastMonth,
    t.reports.last30,
  ]) {
    const control = html.indexOf('aria-label="' + label + '"');
    expect(control).toBeGreaterThan(-1);
    expect(control).toBeLessThan(statement);
  }
});
