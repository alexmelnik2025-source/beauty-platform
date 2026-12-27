import { createElement, memo, useMemo } from 'react';
import { NoticeCard } from './NoticeCard';
import type { Locale } from '../api';
import { dayTitle, isScheduleDate } from '../day';
import { fill, type Dictionary } from '../i18n';
import { pickupLabel } from '../pickupWords';
import { orderWords, voucherMoney } from '../voucherOrders';
import {
  noticeDestination,
  noticeKind,
  type Notice,
  type InboxDestination,
} from '../notifications';

function describeNotice(
  notice: Notice,
  t: Dictionary,
  locale: Locale,
): { title: string; body: string; when?: string; source?: string } {
  const { data } = notice;
  const n = t.notifications;
  const w = n.alerts;
  const kind = noticeKind(notice);
  const day = data.date && isScheduleDate(data.date) ? dayTitle(data.date, locale) : '';
  const details = () =>
    [data.customerName, data.serviceName, data.staffName].filter(Boolean).join(' · ');
  const prepare = () =>
    data.products?.length ? fill(w.prepare, { list: data.products.join(', ') }) : '';
  if (kind)
    return {
      title: n.kind[kind],
      when: day,
      source: data.by === 'client' ? n.byClient : n.bySalon,
      body: [
        data.customerName ?? t.day.walkIn,
        data.serviceName,
        data.staffName,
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
        body: [
          day,
          manager
            ? t.reminder.cover
            : data.shift?.missing
              ? fill(t.reminder.missing, { n: String(data.shift.missing) })
              : t.reminder.review,
        ].join(' · '),
      };
    }
    case 'summary.morning': {
      const s = data.summary;
      return {
        title: data.staffName ? w.mine : w.morning,
        body: [
          day,
          fill(w.visitsCount, { n: String(s?.visits ?? 0) }),
          data.staffName ||
            s?.byStaff?.map((row) => [row.staffName, row.visits].join(' ')).join(', '),
          s?.newClients ? fill(w.newClients, { n: String(s.newClients) }) : '',
          prepare(),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'visits.unclosed': {
      const visits = data.visits ?? [];
      const visit = visits.length === 1 ? visits[0] : null;
      return {
        title: fill(w.unclosed, { n: String(visits.length) }),
        body: [day, visit?.time, visit?.customerName, visit?.serviceName, visit?.staffName]
          .filter(Boolean)
          .join(' · '),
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
      const pickupDay = pickup && isScheduleDate(pickup.date) ? dayTitle(pickup.date, locale) : '';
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
        body: [
          day,
          data.time,
          details(),
          fill(w.waiting, { hours: String(data.waitingHours ?? 0) }),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'appointment.product_added':
      return {
        title: w.productAdded,
        body: [data.products?.join(', '), day, data.time, details()].filter(Boolean).join(' · '),
      };
    default:
      return { title: w.unknown, body: [day, data.time].filter(Boolean).join(' · ') };
  }
}

export const NoticeRow = memo(function NoticeRow({
  notice,
  t,
  locale,
  open,
  canOpenShop,
  error,
  retry,
  retryDisabled,
}: {
  notice: Notice;
  t: Dictionary;
  locale: Locale;
  open: (notice: Notice, destination: InboxDestination | null) => void;
  canOpenShop: boolean;
  error: string | null;
  retry: (id: string) => Promise<void>;
  retryDisabled: boolean;
}) {
  const { title, body, when, source } = useMemo(
    () => describeNotice(notice, t, locale),
    [notice, t, locale],
  );
  const target = noticeDestination(notice, canOpenShop);
  const label = source
    ? [title, [notice.data.time, body].filter(Boolean).join(' '), when, source]
        .filter(Boolean)
        .join(', ')
    : [title, body].filter(Boolean).join(', ');
  return createElement(NoticeCard, {
    notice,
    t,
    open,
    error,
    retry,
    retryDisabled,
    title,
    body,
    when: source ? [when, notice.data.time].filter(Boolean).join(', ') : when,
    source,
    label,
    target,
  });
});
