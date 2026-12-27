import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { DayReport } from '../src/screens/DayReport';

vi.mock('react-native-safe-area-context', () => vi.importActual('react-native-web'));
vi.mock('react-native', () => vi.importActual('react-native-web'));

it('names the open day summary while its report is loading', async () => {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const html = renderToStaticMarkup(
    createElement(DayReport, {
      api: {} as BusinessApi,
      salon: {
        orgId: 'org',
        orgName: 'Salon',
        locationId: 'loc',
        locationName: 'Salon',
        city: 'Warszawa',
        role: 'owner',
        currency: 'PLN',
      },
      date: '2026-12-05',
      locale: 'pl',
      t: pl,
      refresh: 1,
      enabled: true,
      hidden: false,
      refreshProps: {},
      onBack: () => {},
      onVisit: () => {},
    }),
  );
  expect(html).toContain('role="progressbar"');
  expect(html).toContain(`aria-label="${pl.day.summary}: ${pl.loading}"`);
});
