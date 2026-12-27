import { createElement, memo, useMemo } from 'react';
import { NoticeCard } from './NoticeCard';
import type { Locale } from '../api';
import { dayLabel, formatPrice, isScheduleDate, monthTitle } from '../day';
import { fill, type Dictionary } from '../i18n';
import { pickupLabel } from '../pickupWords';
import { orderWords, voucherMoney } from '../voucherOrders';
import {
  noticeDestination,
  noticeKind,
  shownStaff,
  type Notice,
  type InboxDestination,
} from '../notifications';

function describeNotice(
  notice: Notice,
  t: Dictionary,
  locale: Locale,
  ownName: string | null | undefined,
): { title: string; body: string; when?: string; source?: string } {
  const { data } = notice;
  const n = t.notifications;
  const w = n.alerts;
  const kind = noticeKind(notice);
  const day = data.date && isScheduleDate(data.date) ? dayLabel(data.date, locale) : '';
  const staffName = shownStaff(notice, ownName);
  const when = [day, data.time].filter(Boolean).join(', ');
  const details = () =>
    [data.customerName, data.serviceName, staffName].filter(Boolean).join(' · ');
  const prepare = () =>
    data.products?.length ? fill(w.prepare, { list: data.products.join(', ') }) : '';
  if (kind)
    return {
      title: n.kind[kind],
      when,
      source: data.by === 'client' ? n.byClient : n.bySalon,
      body: [
        data.customerName ?? t.day.walkIn,
        data.serviceName,
        staffName,
        kind === 'booked' ? prepare() : '',
      ]
        .filter(Boolean)
        .join(' · '),
    };
  switch (notice.type) {
    case 'settlement.reminder': {
      const manager = data.shift?.kind === 'manager';
      return {
        title: manager
          ? fill(t.reminder.pending, { name: data.staffName ?? '' })
          : t.reminder.title,
        when: day,
        body: manager
          ? t.reminder.cover
          : data.shift?.missing
            ? fill(t.reminder.missing, { n: String(data.shift.missing) })
            : t.reminder.review,
      };
    }
    case 'summary.morning': {
      const s = data.summary;
      return {
        title: data.staffName ? w.mine : w.morning,
        when: day,
        body: [
          fill(w.visitsCount, { n: String(s?.visits ?? 0) }),
          data.staffName
            ? staffName
            : s?.byStaff?.map((row) => [row.staffName, row.visits].join(' ')).join(', '),
          s?.newClients ? fill(w.newClients, { n: String(s.newClients) }) : '',
          prepare(),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'summary.monthly':
    case 'statement.monthly': {
      const own = notice.type === 'statement.monthly' ? data.statement : undefined;
      const s = own ?? data.monthly;
      const sum = s && formatPrice(own ? own.payoutGrosze : s.revenueGrosze, s.currency, locale);
      return {
        title: notice.type === 'summary.monthly' ? w.monthly : w.statement,
        when: s && monthTitle(`${s.month}-01`, locale),
        body: s
          ? [
              fill(w.visitsCount, { n: String(s.visits) }),
              fill(own ? w.payout : w.revenue, { sum: sum! }),
            ].join(' · ')
          : '',
      };
    }
    case 'shop.sync_failed':
      return {
        title: w.syncFailed,
        body: [fill(w.failures, { n: String(data.failures ?? 2) }), data.errorCode]
          .filter(Boolean)
          .join(' · '),
      };
    case 'shop.low_stock':
      return {
        title: w.lowStock,
        body: [
          data.productName,
          fill(w.stockLevel, {
            stock: String(data.stock ?? 0),
            threshold: String(data.threshold ?? 0),
          }),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'shop.order_new':
    case 'shop.order_cancelled': {
      const pickup = data.order?.pickup;
      const pickupDay = pickup && isScheduleDate(pickup.date) ? dayLabel(pickup.date, locale) : '';
      return {
        title: notice.type === 'shop.order_new' ? w.orderNew : w.orderCancelled,
        body: [
          data.order?.number,
          pickup
            ? `${pickupLabel(t)}: ${[pickupDay, pickup.time].filter(Boolean).join(', ')}`
            : t.shipping.title,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'voucher.order_new': {
      const order = data.voucherOrder;
      const words = orderWords[locale];
      return {
        title: words.newOrder,
        body: fill(words.newOrderBody, {
          name: data.customerName ?? words.client,
          amount: order ? voucherMoney(order.amountGrosze, order.currency, locale) : '',
        }),
      };
    }
    case 'appointment.awaiting_approval':
      return {
        title: w.approval,
        when,
        body: [details(), fill(w.waiting, { hours: String(data.waitingHours ?? 0) })]
          .filter(Boolean)
          .join(' · '),
      };
    case 'appointment.product_added':
      return {
        title: w.productAdded,
        when,
        body: [data.products?.join(', '), details()].filter(Boolean).join(' · '),
      };
    default:
      return { title: w.unknown, when, body: '' };
  }
}

export const NoticeRow = memo(function NoticeRow({
  notice,
  t,
  locale,
  ownName,
  arrived,
  first,
  last,
  open,
  canOpenShop,
  error,
  retry,
  retryDisabled,
}: {
  notice: Notice;
  t: Dictionary;
  locale: Locale;
  /** See `shownStaff`. */
  ownName?: string | null;
  arrived: string;
  /** Its place in the white card of the group. */
  first: boolean;
  last: boolean;
  open: (notice: Notice, destination: InboxDestination | null) => void;
  canOpenShop: boolean;
  error: string | null;
  retry: (id: string) => Promise<void>;
  retryDisabled: boolean;
}) {
  const { title, body, when, source } = useMemo(
    () => describeNotice(notice, t, locale, ownName),
    [notice, t, locale, ownName],
  );
  const target = noticeDestination(notice, canOpenShop);
  // The titles of new visits already say who made them.
  const kind = noticeKind(notice);
  const by = kind === 'rescheduled' || kind === 'cancelled' ? source : undefined;
  return createElement(NoticeCard, {
    notice,
    t,
    open,
    error,
    retry,
    retryDisabled,
    title: by ? `${title} ${by}` : title,
    body,
    when,
    arrived,
    first,
    last,
    label: [title, when, body, source, arrived].filter(Boolean).join(', '),
    target,
  });
});
