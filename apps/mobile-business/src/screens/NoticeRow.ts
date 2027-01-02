import { clockText } from '../american';
import { createElement, memo, useMemo } from 'react';
import { baseErrorText } from '../baseStatus';
import { dailyReportWords } from './dailyReportWords';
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

function localWhen(day: string, time: string) {
  return [day, /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? clockText(time) : '']
    .filter(Boolean)
    .join(', ');
}

function hasMoney(amount: number, currency: string) {
  return Number.isFinite(amount) && typeof currency === 'string' && /^[a-z]{3}$/i.test(currency);
}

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
  const when = localWhen(day, data.time);
  const details = () =>
    [data.customerName, data.serviceName, staffName].filter(Boolean).join(' · ');
  const products = () =>
    Array.isArray(data.products)
      ? data.products.filter((item) => typeof item === 'string').join(', ')
      : '';
  const prepare = () => {
    const list = products();
    return list ? fill(w.prepare, { list }) : '';
  };
  if (kind)
    return {
      title: n.kind[kind],
      when,
      source: data.by === 'client' ? n.byClient : data.by === 'salon' ? n.bySalon : undefined,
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
    case 'summary.daily':
      return { title: dailyReportWords[locale].title, when: day, body: '' };
    case 'summary.morning': {
      const s = data.summary;
      return {
        title: data.staffName ? w.mine : w.morning,
        when: day,
        body: [
          Number.isFinite(s?.visits) ? fill(w.visitsCount, { n: String(s?.visits) }) : '',
          data.staffName
            ? staffName
            : (Array.isArray(s?.byStaff) ? s.byStaff : [])
                .filter((row) => row?.staffName && Number.isFinite(row.visits))
                .map((row) => [row.staffName, row.visits].join(' '))
                .join(', '),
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
      const amount = own ? own.payoutGrosze : s?.revenueGrosze;
      const month = s && `${s.month}-01`;
      return {
        title: notice.type === 'summary.monthly' ? w.monthly : w.statement,
        when: month && isScheduleDate(month) ? monthTitle(month, locale) : undefined,
        body: [
          Number.isFinite(s?.visits) ? fill(w.visitsCount, { n: String(s?.visits) }) : '',
          s && amount !== undefined && hasMoney(amount, s.currency)
            ? fill(own ? w.payout : w.revenue, { sum: formatPrice(amount, s.currency, locale) })
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'shop.sync_failed':
      return {
        title: w.syncFailed,
        body: [
          Number.isFinite(data.failures) ? fill(w.failures, { n: String(data.failures) }) : '',
          data.errorCode ? baseErrorText(data.errorCode, t) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'shop.low_stock':
      return {
        title: w.lowStock,
        body: [
          data.productName,
          Number.isFinite(data.stock) && Number.isFinite(data.threshold)
            ? fill(w.stockLevel, {
                stock: String(data.stock),
                threshold: String(data.threshold),
              })
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'shop.order_new':
    case 'shop.order_cancelled': {
      const pickup = data.order?.pickup;
      const pickupDay = pickup && isScheduleDate(pickup.date) ? dayLabel(pickup.date, locale) : '';
      const slot = pickup && localWhen(pickupDay, pickup.time);
      return {
        title: notice.type === 'shop.order_new' ? w.orderNew : w.orderCancelled,
        body: [
          data.order?.number,
          slot ? `${pickupLabel(t)}: ${slot}` : pickup === null ? t.shipping.title : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'review.new':
    case 'review.private':
      return {
        title: notice.type === 'review.new' ? w.reviewNew : w.privateNew,
        body: t.reviews.open,
      };
    case 'voucher.order_new': {
      const order = data.voucherOrder;
      const words = orderWords[locale];
      const name = data.customerName ?? words.client;
      return {
        title: words.newOrder,
        body:
          order && hasMoney(order.amountGrosze, order.currency)
            ? fill(words.newOrderBody, {
                name,
                amount: voucherMoney(order.amountGrosze, order.currency, locale),
              })
            : name,
      };
    }
    case 'appointment.awaiting_approval':
      return {
        title: w.approval,
        when,
        body: [
          details(),
          Number.isFinite(data.waitingHours)
            ? fill(w.waiting, { hours: String(data.waitingHours) })
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'appointment.product_added':
      return {
        title: w.productAdded,
        when,
        body: [products(), details()].filter(Boolean).join(' · '),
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
