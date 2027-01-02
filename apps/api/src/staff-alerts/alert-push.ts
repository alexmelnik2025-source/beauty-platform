import { LOCALE_TAGS } from '../booking/booking-templates';
import { clockText, salonWords, shortDate } from '../common/usa';
import type { Locale } from '../generated/prisma/client';
import type { NotificationData } from '../common/system.responses';
import { firstName, personField, pushBody, pushTitle, serviceField } from '../push/push-fit';
import type { PushMessage } from '../push/push.sender';
import { formatMoney, formatWholeMoney } from '../common/currency';
import {
  SETTLEMENT_WORDS,
  ALERT_WORDS,
  DAILY_WORDS,
  fill,
  MONTHLY_WORDS,
  ORDER_WORDS,
  REVIEW_WORDS,
  VOUCHER_ORDER_WORDS,
} from './staff-alert-texts';

/** The automation kinds (owner 08.12.2026); see NOTIFICATION_TYPES. */
export const ALERT_TYPES = [
  'summary.morning',
  'summary.daily',
  'visits.unclosed',
  'settlement.reminder',
  'shop.sync_failed',
  'shop.low_stock',
  'shop.order_new',
  'shop.order_cancelled',
  'voucher.order_new',
  'review.new',
  'review.private',
  'appointment.awaiting_approval',
  'summary.monthly',
  'statement.monthly',
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export function isAlertType(type: string): type is AlertType {
  return (ALERT_TYPES as readonly string[]).includes(type);
}

/**
 * The push of an automation feed row, in the user's language. A tap opens the page the feed row
 * opens: the day in the calendar, the visit, the shop, its orders or its Base settings.
 */
export function alertPushMessage(
  locale: Locale,
  notification: { type: AlertType; appointmentId: string | null; data: unknown; id?: string },
  timeZone: string,
): PushMessage {
  const localeTag = LOCALE_TAGS[locale];
  const dayText = (date: string) => shortDate(date, localeTag, timeZone);
  const hour = (time: string) => clockText(time, localeTag, timeZone);
  const w = ALERT_WORDS[locale];
  const data = (notification.data ?? {}) as Partial<NotificationData>;
  const day = data.date ? `?date=${data.date}` : '';
  const calendar = `/${locale}/app/calendar${day}`;
  const tag = `${notification.type}:${data.locationId ?? ''}:${data.date ?? ''}`;
  switch (notification.type) {
    case 'settlement.reminder': {
      const words = salonWords(SETTLEMENT_WORDS, locale, timeZone, {
        en: { cover: 'The cash drawer for {date} can’t be closed. Settle for them?' },
      });
      const shift = data.shift;
      const manager = shift?.kind === 'manager';
      const end = shift?.kind === 'end';
      const values = {
        date: data.date ? dayText(data.date) : '',
        n: shift?.missing ?? 0,
      };
      return {
        title: pushTitle(
          (name) =>
            fill(manager ? words.manager : end ? words.end : words.remind, { ...values, name }),
          data.staffName ?? '',
        ),
        body: fill(
          manager ? words.cover : end || !shift?.missing ? words.review : words.missing,
          values,
        ),
        url: calendar,
        tag: tag + ':' + (shift?.staffId ?? ''),
      };
    }
    case 'summary.daily':
      return {
        title: DAILY_WORDS[locale].ready,
        body: data.date ?? '',
        url: `/${locale}/app/notifications`,
        tag,
      };
    case 'summary.morning': {
      const s = data.summary;
      const body = pushBody([
        `${w.visits}: ${s?.visits ?? 0}`,
        // A specialist's own day lists the times; the salon's day — who works how much.
        data.staffName
          ? null
          : { items: (s?.byStaff ?? []).map((row) => `${row.staffName} ${row.visits}`) },
        s?.newClients ? `${w.newClients}: ${s.newClients}` : null,
        { label: w.prepare, items: data.products ?? [] },
      ]);
      return {
        title: data.staffName ? w.morningMineTitle : w.morningTitle,
        body,
        url: calendar,
        tag,
      };
    }
    case 'visits.unclosed': {
      const visits = data.visits ?? [];
      return {
        title: fill(w.unclosedTitle, { count: visits.length }),
        body: pushBody([
          {
            items: visits.map((v) =>
              [hour(v.time), firstName(v.customerName), v.staffName].filter(Boolean).join(' '),
            ),
            separator: ' · ',
          },
        ]),
        url: calendar,
        tag,
      };
    }
    case 'shop.sync_failed':
      return {
        title: w.syncFailedTitle,
        body: pushBody([
          fill(w.syncFailedBody, { failures: data.failures ?? 2, code: data.errorCode ?? '' }),
        ]),
        url: `/${locale}/app/shop/settings`,
        tag: `${notification.type}:${data.locationId ?? ''}`,
      };
    case 'review.new':
    case 'review.private': {
      const words = REVIEW_WORDS[locale];
      return {
        title: notification.type === 'review.new' ? words.review : words.message,
        body: words.open,
        url: `/${locale}/app/reviews`,
      };
    }
    case 'shop.low_stock':
      return {
        title: pushTitle((name) => fill(w.lowStockTitle, { name }), data.productName ?? ''),
        body: fill(w.lowStockBody, { stock: data.stock ?? 0, threshold: data.threshold ?? 0 }),
        url: `/${locale}/app/shop`,
        tag: `${notification.type}:${data.productId ?? ''}`,
      };
    case 'shop.order_new':
    case 'shop.order_cancelled': {
      const words = salonWords(ORDER_WORDS, locale, timeZone, {
        en: { cancelled: 'The client canceled an order' },
      });
      const order = data.order;
      const pickup = order?.pickup;
      return {
        title: notification.type === 'shop.order_new' ? words.new : words.cancelled,
        body: [
          order?.number,
          pickup ? `${words.pickup}: ${dayText(pickup.date)} ${hour(pickup.time)}` : words.shipping,
        ]
          .filter(Boolean)
          .join(' · '),
        url: `/${locale}/app/shop/orders`,
        // A cancellation replaces the «new order» still on the screen.
        tag: `shop.order:${order?.id ?? ''}`,
      };
    }
    case 'voucher.order_new': {
      const words = salonWords(VOUCHER_ORDER_WORDS, locale, timeZone, {
        en: { title: 'New gift card' },
        es: { title: 'Nueva tarjeta de regalo' },
      });
      const order = data.voucherOrder;
      return {
        title: words.title,
        body: [
          firstName(data.customerName),
          order && formatWholeMoney(order.amountGrosze, order.currency, locale),
          words.waiting,
        ]
          .filter(Boolean)
          .join(', '),
        url: `/${locale}/app/vouchers`,
        tag: `voucher.order:${order?.id ?? ''}`,
      };
    }
    case 'summary.monthly': {
      const m = MONTHLY_WORDS[locale];
      const s = data.monthly;
      const money = (g: number) => formatMoney(g, s?.currency ?? 'PLN', locale);
      return {
        title: fill(m.summaryTitle, { month: monthLabel(s?.month ?? '') }),
        body: s
          ? [
              `${m.revenue}: ${money(s.revenueGrosze)}`,
              `${m.ownerEarnings}: ${money(s.ownerEarningsGrosze)}`,
              `${m.noShows}: ${s.noShows}`,
            ].join(' · ')
          : '',
        url: s ? reportsUrl(locale, s.month) : `/${locale}/app/reports`,
        tag: `${notification.type}:${data.locationId ?? ''}:${s?.month ?? ''}`,
      };
    }
    case 'statement.monthly': {
      const m = MONTHLY_WORDS[locale];
      const s = data.statement;
      return {
        title: fill(m.statementTitle, { month: monthLabel(s?.month ?? '') }),
        body: s
          ? `${m.visits}: ${s.visits} · ${m.payout}: ${formatMoney(s.payoutGrosze, s.currency, locale)}`
          : '',
        url: `/${locale}/app/statement${s ? `?month=${s.month}` : ''}`,
        tag: `${notification.type}:${data.locationId ?? ''}:${s?.month ?? ''}`,
      };
    }
    case 'appointment.awaiting_approval': {
      const when = data.date ? dayText(data.date) : '';
      return {
        title: w.approvalTitle,
        body: pushBody([
          [when, data.time && hour(data.time)].filter(Boolean).join(' '),
          firstName(data.customerName),
          serviceField(data.serviceName),
          personField(data.staffName),
          fill(w.approvalBody, { hours: data.waitingHours ?? 0 }),
        ]),
        url: `${calendar}${notification.appointmentId ? `${day ? '&' : '?'}visit=${notification.appointmentId}` : ''}`,
        tag: notification.appointmentId ?? tag,
      };
    }
  }
}

/** 2026-11 → 11.2026 */
export const monthLabel = (month: string) =>
  month ? `${month.slice(5, 7)}.${month.slice(0, 4)}` : '';

/** «Raporty» of that month (the month before the 1st it was sent on). */
export function reportsUrl(locale: string, month: string): string {
  const from = `${month}-01`;
  const [y, mo] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  const last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  return `/${locale}/app/reports?from=${from}&to=${last}`;
}
