import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import type { Locale } from '../src/api';
import type { Notice } from '../src/notifications';
import { pickupLabel } from '../src/pickupWords';
import { NoticeRow } from '../src/screens/NoticeRow';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function renderRow(locale: Locale, type: Notice['type'], data: Partial<Notice['data']>) {
  const html = renderToStaticMarkup(
    createElement(NoticeRow, {
      locale,
      t: DICTIONARIES[locale],
      canOpenShop: true,
      open: jest.fn(),
      error: null,
      retry: async () => {},
      retryDisabled: false,
      arrived: '23:13',
      first: true,
      last: true,
      notice: {
        id: 'notice',
        organizationId: 'org',
        type,
        read: false,
        appointmentId: type === 'appointment.booked' ? 'visit' : null,
        createdAt: '2026-12-01T09:00:00Z',
        data: { locationId: 'loc', date: '2026-12-01', time: '10:00', ...data },
      },
    }),
  );
  return {
    text: html.replace(/<[^>]*>/g, ''),
    button: html.split('<').find((tag) => tag.includes('role="button"')),
  };
}

it.each(LOCALES)('%s shows and announces products reserved while booking', (locale) => {
  const products = ['Pomada ×2', 'Wosk ×1'];
  const row = renderRow(locale, 'appointment.booked', {
    by: 'client',
    customerName: 'Ewa',
    products,
  });
  const expected = fill(DICTIONARIES[locale].notifications.alerts.prepare, {
    list: products.join(', '),
  });
  expect(row.text).toContain(expected);
  expect(row.button).toContain(expected);
});

it.each(['invalid', '2026-02-30'])('keeps pickup time without inventing a day for %s', (date) => {
  const row = renderRow('pl', 'shop.order_new', {
    order: { id: 'o', number: '#12345678', pickup: { date, time: '14:30' } },
  });
  const expected = '#12345678 · ' + pickupLabel(DICTIONARIES.pl) + ': 14:30';
  expect(row.text).toContain(expected);
  expect(row.button).toContain(expected);
});
