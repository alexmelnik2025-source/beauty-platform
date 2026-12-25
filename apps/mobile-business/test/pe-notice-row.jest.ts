import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactElement } from 'react';
import { NoticeRow } from '../src/screens/NoticeRow';
import type { InboxDestination, Notice } from '../src/notifications';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { NoticeCard } from '../src/screens/NoticeCard';

jest.mock('../src/screens/NoticeCard', () => ({ NoticeCard: jest.fn(() => null) }));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (element: ReactElement) => string;
}>('react-dom/server');
const base: Notice = {
  id: 'notice',
  organizationId: 'org',
  appointmentId: null,
  type: 'summary.morning',
  read: true,
  createdAt: '2026-12-08T08:30:00Z',
  data: { locationId: 'salon', date: '2026-12-08', time: '09:30' },
};
const visit = {
  appointmentId: 'visit',
  time: '11:15',
  customerName: 'Ewa',
  serviceName: 'Strzyżenie',
  staffName: 'Anna',
};
const cases: {
  type: string;
  data: Partial<Notice['data']>;
  title: keyof typeof DICTIONARIES.pl.notifications.alerts;
  detail: string;
  target: InboxDestination | null;
  appointmentId?: string;
}[] = [
  {
    type: 'summary.morning',
    data: {
      summary: {
        visits: 3,
        newClients: 1,
        byStaff: [{ staffName: 'Anna', visits: 3 }],
        wishes: [],
      },
      products: ['Pomada ×2'],
    },
    title: 'morning',
    detail: 'Anna 3',
    target: { screen: 'day', date: base.data.date },
  },
  {
    type: 'visits.unclosed',
    data: { visits: [visit] },
    title: 'unclosed',
    detail: '11:15',
    target: { screen: 'visit', id: 'visit' },
  },
  {
    type: 'shop.sync_failed',
    data: { failures: 4, errorCode: 'BASE_TIMEOUT' },
    title: 'syncFailed',
    detail: 'BASE_TIMEOUT',
    target: { screen: 'shopSettings' },
  },
  {
    type: 'shop.low_stock',
    data: { productName: 'Pomada', stock: 0, threshold: 3 },
    title: 'lowStock',
    detail: 'Pomada',
    target: { screen: 'stock' },
  },
  {
    type: 'shop.order_new',
    data: {
      order: { id: 'o', number: '#1A2B3C4D', pickup: { date: '2026-12-28', time: '14:30' } },
    },
    title: 'orderNew',
    detail: ', 14:30',
    target: { screen: 'orders' },
  },
  {
    type: 'shop.order_cancelled',
    data: { order: { id: 'o', number: '#1A2B3C4D', pickup: null } },
    title: 'orderCancelled',
    detail: '#1A2B3C4D · ',
    target: { screen: 'orders' },
  },
  {
    type: 'appointment.awaiting_approval',
    appointmentId: 'visit',
    data: { waitingHours: 5, customerName: 'Ewa' },
    title: 'approval',
    detail: 'Ewa',
    target: { screen: 'visit', id: 'visit' },
  },
  {
    type: 'appointment.product_added',
    appointmentId: 'visit',
    data: { products: ['Pomada ×2', 'Wosk ×1'] },
    title: 'productAdded',
    detail: 'Pomada ×2, Wosk ×1',
    target: { screen: 'visit', id: 'visit' },
  },
  {
    type: 'future.event',
    appointmentId: 'unrelated',
    data: {},
    title: 'unknown',
    detail: '09:30',
    target: null,
  },
];

it.each(cases)('renders and opens $type in each supported language', (example) => {
  const card = jest.mocked(NoticeCard);
  for (const locale of LOCALES) {
    card.mockClear();
    const t = DICTIONARIES[locale];
    const notice = {
      ...base,
      type: example.type as Notice['type'],
      appointmentId: example.appointmentId ?? null,
      data: { ...base.data, ...example.data },
    };
    const open = jest.fn();
    renderToStaticMarkup(
      createElement(NoticeRow, {
        notice,
        t,
        locale,
        open,
        canOpenShop: true,
        error: null,
        retry: async () => {},
        retryDisabled: false,
      }),
    );
    const rendered = card.mock.calls[0]![0];
    expect(rendered.title).toBe(t.notifications.alerts[example.title].replace('{n}', '1'));
    expect(rendered.body).toContain(example.detail);
    expect(rendered.label).not.toContain('undefined');
    expect(rendered.target).toEqual(example.target);
  }
});

it.each(LOCALES)(
  'keeps the appointment time visible and spoken once without a valid date (%s)',
  (locale) => {
    const card = jest.mocked(NoticeCard);
    card.mockClear();
    const t = DICTIONARIES[locale];
    renderToStaticMarkup(
      createElement(NoticeRow, {
        notice: {
          ...base,
          type: 'appointment.cancelled',
          data: { ...base.data, date: 'invalid', by: 'client', customerName: null },
        },
        t,
        locale,
        open: jest.fn(),
        canOpenShop: false,
        error: null,
        retry: async () => {},
        retryDisabled: false,
      }),
    );
    const { when, label, target } = card.mock.calls[0]![0];
    expect(when).toBe('09:30');
    expect(label).toBe(
      [t.notifications.kind.cancelled, `09:30 ${t.day.walkIn}`, t.notifications.byClient].join(
        ', ',
      ),
    );
    expect(target).toBeNull();
  },
);
