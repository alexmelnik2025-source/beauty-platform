import { browserNumberParts } from './phoneIntl';
import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BusinessApi } from '../src/api';
import { DeliveryCard } from '../src/screens/DeliveryCard';
import { NoticeRow } from '../src/screens/NoticeRow';
import { StatementResult } from '../src/screens/MyStatementSection';
import { statementLabels } from '../src/screens/myStatementLabels';
import { supplierOptions } from '../src/screens/DeliverySupplierPicker';
import { offerState } from '../src/screens/RebookOfferSection';

jest.mock('../src/screens/ProductSalesSection', () => ({}));
jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('%s keeps unread status and full text on the notification button', (locale) => {
  const t = DICTIONARIES[locale];
  const product = 'Masque '.repeat(15).trim();
  const html = render(
    createElement(NoticeRow, {
      t,
      locale,
      canOpenShop: false,
      error: null,
      open: jest.fn(),
      retry: async () => {},
      retryDisabled: false,
      arrived: '23:13',
      first: true,
      last: true,
      notice: {
        id: 'n',
        type: 'summary.morning',
        organizationId: 'org',
        appointmentId: null,
        read: false,
        createdAt: '2026-12-08T08:30:00Z',
        data: { locationId: 'loc', date: '2026-12-08', time: '09:00', products: [product] },
      },
    }),
  );
  const tag = html.split('<').find((part) => part.includes('role="button"'));
  expect(tag).toContain(
    'aria-label="' + t.notifications.unread + ': ' + t.notifications.alerts.morning,
  );
  expect(tag).toContain(product);
  expect(tag).not.toMatch(/undefined|notifications\./);
});

it.each(LOCALES)('%s pairs each amount with its label and keeps the last grosz', (locale) => {
  const t = DICTIONARIES[locale];
  const labels = statementLabels[locale];
  const amount = Number.MAX_SAFE_INTEGER;
  const html = render(
    createElement(StatementResult, {
      locale,
      t,
      error: null,
      retry: jest.fn(),
      row: {
        month: '2026-11',
        staffName: 'Anna',
        currency: 'PLN',
        visits: 1,
        revenueGrosze: amount,
        commissionPercent: 100,
        commissionGrosze: amount,
        productsGrosze: 0,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: amount,
      },
    }),
  );
  // Zloty reads "… zł" in every language (owner 26.12).
  const formatter = new Intl.NumberFormat('pl-PL', {
    style: 'currency',
    currency: 'PLN',
  });
  const expected = browserNumberParts
    .call(formatter, 90071992547409)
    .map((part) => (part.type === 'fraction' ? '91' : part.value))
    .join('');
  expect(html).toContain(labels.payout + ' · ' + expected);
  expect(html).toContain('aria-label="' + labels.revenue + ' · ' + expected + '"');
  expect(html).not.toContain(labels.empty);
});

it.each(LOCALES)('%s does not invent suppliers for an empty inventory', (locale) => {
  const t = DICTIONARIES[locale];
  const html = render(
    createElement(DeliveryCard, {
      api: new BusinessApi('', { get: async () => null, set: async () => {} }),
      salon: {
        orgId: 'org',
        orgName: 'Studio',
        locationId: 'loc',
        locationName: 'Studio',
        city: '',
        role: 'manager',
        currency: 'PLN',
      },
      products: [],
      sold30: new Map(),
      t,
      onSaved: jest.fn(),
    }),
  );
  expect(html).toContain(t.products.empty);
  expect(html).not.toContain('delivery-suppliers');
  const all = t.products.supplierAll;
  expect(supplierOptions([], all, '')).toEqual([{ value: '', label: all }]);
  expect(supplierOptions([], all, 'zzz')).toEqual([]);
});

it('keeps a confirmed send visible even when the offer has since been disabled', () => {
  const off = { enabled: false, available: false, sentAt: null };
  expect(offerState(off)).toBe('hidden');
  expect(offerState({ ...off, sentAt: '2026-12-08T12:00:00Z' })).toBe('sent');
});
