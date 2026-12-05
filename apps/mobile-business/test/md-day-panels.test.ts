import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { DaySummaryPanel } from '../src/screens/DaySummaryPanel';

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock('react-native', () => vi.importActual('react-native-web'));

it('names the open day summary while its report is loading', async () => {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  const html = renderToStaticMarkup(
    createElement(DaySummaryPanel, {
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
      currency: 'PLN',
      locale: 'pl',
      t: pl,
      refresh: 1,
    }),
  );
  expect(html).toContain('role="progressbar"');
  expect(html).toContain(`aria-label="${pl.day.summary}: ${pl.loading}"`);
});
