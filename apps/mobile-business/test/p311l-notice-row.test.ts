import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { formatPrice, monthTitle } from '../src/day';
import type { Notice } from '../src/notifications';
import { NoticeCard } from '../src/screens/NoticeCard';
import { NoticeRow } from '../src/screens/NoticeRow';

vi.mock('../src/screens/NoticeCard', () => ({ NoticeCard: vi.fn(() => null) }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

describe.each(LOCALES)('notice details in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const w = t.notifications.alerts;
  function row(type: Notice['type'], fields: Record<string, unknown>) {
    vi.mocked(NoticeCard).mockClear();
    renderToStaticMarkup(
      createElement(NoticeRow, {
        notice: {
          id: 'n',
          organizationId: 'org',
          appointmentId: null,
          type,
          read: false,
          createdAt: '2026-12-31T23:00:00Z',
          data: { locationId: 'loc', date: '2027-01-01', time: '00:00', ...fields },
        },
        t,
        locale,
        arrived: '00:00',
        first: true,
        last: true,
        open: vi.fn(),
        canOpenShop: true,
        error: null,
        retry: async () => {},
        retryDisabled: false,
      }),
    );
    return vi.mocked(NoticeCard).mock.calls[0]![0];
  }

  it('opens reviews for both kinds of feedback without showing client details', () => {
    for (const type of ['review.new', 'review.private'] as const) {
      const card = row(type, { customerName: 'Ewa' });
      expect(card.title).toBe(type === 'review.new' ? w.reviewNew : w.privateNew);
      expect(card.label).not.toContain('Ewa');
      expect(card.target).toEqual({ screen: 'reviews' });
    }
  });

  it('keeps real zero totals when the month is impossible', () => {
    const card = row('summary.monthly', {
      monthly: { month: '2026-13', visits: 0, revenueGrosze: 0, currency: 'PLN' },
    });
    expect(card.when).toBeFalsy();
    expect(card.body).toBe(
      [
        fill(w.visitsCount, { n: '0' }),
        fill(w.revenue, { sum: formatPrice(0, 'PLN', locale) }),
      ].join(' · '),
    );
  });

  it('keeps the statement month without an amount or visit count', () => {
    const card = row('statement.monthly', { statement: { month: '2026-12', currency: 'PLN' } });
    expect(card.when).toBe(monthTitle('2026-12-01', locale));
    expect(card.body).toBe('');
    expect(card.label).toBe([w.statement, card.when, '00:00'].join(', '));
  });

  it('keeps visits when currency is missing', () => {
    expect(
      row('summary.monthly', { monthly: { month: '2026-12', visits: 2, revenueGrosze: 300 } }).body,
    ).toBe(fill(w.visitsCount, { n: '2' }));
  });

  it('does not attribute an unknown cancellation to the salon', () => {
    const card = row('appointment.cancelled', { customerName: 'Ewa', time: '25:00' });
    expect(card.title).toBe(t.notifications.kind.cancelled);
    expect(card.label).not.toContain(t.notifications.bySalon);
  });

  it('keeps local midnight and skips invalid times', () => {
    const card = row('appointment.rescheduled', { by: 'salon' });
    expect(card.when).toMatch(/, 00:00$/);
    expect(row('appointment.rescheduled', { time: '25:00' }).when).toBe(
      card.when?.split(', 00:00')[0],
    );
  });

  it('distinguishes missing delivery details from explicit courier delivery', () => {
    expect(row('shop.order_new', {}).body).toBe('');
    expect(row('shop.order_new', { order: { number: '#12', pickup: null } }).body).toBe(
      '#12 · ' + t.shipping.title,
    );
  });

  it('omits empty pickup details', () => {
    expect(
      row('shop.order_cancelled', {
        order: { number: '#12', pickup: { date: '2026-02-30', time: '' } },
      }).body,
    ).toBe('#12');
  });

  it('keeps the voucher customer when currency is invalid', () => {
    expect(
      row('voucher.order_new', {
        customerName: 'Ewa',
        voucherOrder: { amountGrosze: 500, currency: '?' },
      }).body,
    ).toBe('Ewa');
  });

  it('keeps valid staff rows without inventing a total', () => {
    expect(
      row('summary.morning', { summary: { byStaff: [null, {}, { staffName: 'Ewa', visits: 1 }] } })
        .body,
    ).toBe('Ewa 1');
  });

  it.each([
    ['BASE_TOKEN_INVALID', 'token'],
    ['BASE_RECONNECT', 'token'],
    ['BASE_UNREACHABLE', 'unreachable'],
    ['BASE_SYNC_TOO_SOON', 'tooSoon'],
    ['OTHER_MARKET', 'otherMarket'],
    ['INTERNAL', 'other'],
    ['FUTURE_FAILURE', 'other'],
  ] as const)('translates %s for the owner and screen reader', (errorCode, key) => {
    const card = row('shop.sync_failed', { errorCode, failures: 3 });
    const message = fill(w.failures, { n: '3' }) + ' · ' + t.shop.base.errors[key];
    expect(card.body).toBe(message);
    expect(card.label).toContain(message);
    expect(card.label).not.toContain(errorCode);
  });

  it.each([
    ['shop.sync_failed', { errorCode: 'TIMEOUT' }, t.shop.base.errors.unreachable],
    ['shop.low_stock', { productName: 'Wax' }, 'Wax'],
    ['appointment.awaiting_approval', { customerName: 'Ewa' }, 'Ewa'],
  ] as const)('does not invent missing numbers for %s', (type, data, expected) => {
    expect(row(type, data).body).toBe(expected);
  });
});
