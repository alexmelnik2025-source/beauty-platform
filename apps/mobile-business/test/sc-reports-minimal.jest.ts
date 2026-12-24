import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { statementLabels } from '../src/screens/myStatementLabels';
import { ReportsScreen, ReportStatement } from '../src/screens/ReportsScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));

it.each(LOCALES)(
  'keeps only four period controls on the overview and the statement in the team report in %s',
  (locale) => {
    const { renderToStaticMarkup } = jest.requireActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const t = DICTIONARIES[locale];
    const props = {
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
    } as const;
    const html = renderToStaticMarkup(createElement(ReportsScreen, props));
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain(statementLabels[locale].title);
    expect(renderToStaticMarkup(createElement(ReportStatement, props))).toContain(
      statementLabels[locale].title,
    );
    expect(html).not.toContain(t.reports.lastMonth);
    expect(html).not.toContain(t.reports.last30);
    for (const label of [t.reports.today, t.reports.month, t.reports.year, t.reports.custom]) {
      const control = html.indexOf('aria-label="' + label + '"');
      expect(control).toBeGreaterThan(-1);
    }
  },
);
