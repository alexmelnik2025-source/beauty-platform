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
const cases: {
  type: string;
  data: Partial<Notice['data']>;
  title: keyof typeof DICTIONARIES.pl.notifications.alerts;
  detail: string | ((t: typeof DICTIONARIES.pl) => string);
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
    type: 'summary.monthly',
    data: {
      monthly: {
        month: '2026-11',
        currency: 'PLN',
        revenueGrosze: 1234500,
        ownerEarningsGrosze: 500000,
        visits: 87,
        noShows: 2,
        payouts: [],
        topServices: [],
      },
    },
    title: 'monthly',
    detail: '87',
    target: null,
  },
  {
    type: 'statement.monthly',
    data: {
      statement: {
        month: '2026-11',
        currency: 'PLN',
        staffName: 'Anna',
        visits: 41,
        revenueGrosze: 400000,
        commissionPercent: 40,
        commissionGrosze: 160000,
        productsGrosze: 0,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 160000,
      },
    },
    title: 'statement',
    detail: '41',
    target: null,
  },
  {
    type: 'shop.sync_failed',
    data: { failures: 4, errorCode: 'BASE_TIMEOUT' },
    title: 'syncFailed',
    detail: (t) => t.shop.base.errors.unreachable,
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
    detail: '',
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
        arrived: '23:13',
        first: true,
        last: true,
      }),
    );
    const rendered = card.mock.calls[0]![0];
    expect(rendered.title).toBe(t.notifications.alerts[example.title]);
    const detail = typeof example.detail === 'string' ? example.detail : example.detail(t);
    expect(rendered.body).toContain(detail);
    if (example.type === 'shop.sync_failed') {
      expect(rendered.label).toContain(detail);
      expect(rendered.label).not.toContain('BASE_TIMEOUT');
    }
    if (example.type === 'future.event') expect(rendered.when).toContain('09:30');
    expect(rendered.label.startsWith(rendered.title)).toBe(true);
    expect(rendered.label.endsWith(', 23:13')).toBe(true);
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
        arrived: '23:13',
        first: true,
        last: true,
      }),
    );
    const { when, label, target } = card.mock.calls[0]![0];
    expect(when).toBe('09:30');
    expect(label).toBe(
      [
        t.notifications.kind.cancelled,
        '09:30',
        t.day.walkIn,
        t.notifications.byClient,
        '23:13',
      ].join(', '),
    );
    expect(target).toBeNull();
  },
);
