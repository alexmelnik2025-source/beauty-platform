import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ClientHistory } from '../src/screens/ClientScreen';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('pages upcoming and past visits independently after filtering and sorting', () => {
  const visits = Array.from({ length: 60 }, (_, i) => ({
    id: 'id-' + i,
    locationId: i % 3 === 0 ? 'another' : 'loc',
    start: new Date(Date.UTC(i % 2 ? 2100 : 2020, 0, i + 1)).toISOString(),
    status: 'confirmed' as const,
    serviceName: 'service-' + i + '-',
    staffName: 'Anna',
  }));
  const render = (rows: typeof visits) =>
    renderToStaticMarkup(
      createElement(ClientHistory, {
        visits: rows,
        products: { purchases: [], totals: [] },
        locationId: 'loc',
        timeZone: 'Europe/Warsaw',
        locale: 'pl',
        t: DICTIONARIES.pl,
      }),
    );
  const exactPage = render(visits);
  expect(exactPage).not.toContain('service-0-');
  expect(exactPage).not.toContain('Więcej:');
  expect(exactPage.indexOf('service-1-')).toBeLessThan(exactPage.indexOf('service-5-'));
  expect(exactPage.indexOf('service-58-')).toBeLessThan(exactPage.indexOf('service-56-'));
  const long = render([
    ...visits,
    { ...visits[1]!, id: 'last', serviceName: 'last future', start: '2101-01-01' },
  ]);
  expect(long).toContain('Więcej: ' + DICTIONARIES.pl.clients.upcoming);
  expect(long).not.toContain('last future');
});
