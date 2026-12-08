import type { Locale } from '../generated/prisma/client';
import type { NotificationData } from '../common/system.responses';
import type { PushMessage } from '../push/push.sender';
import { ALERT_WORDS, fill } from './staff-alert-texts';

/** The automation kinds (owner 08.12.2026); see NOTIFICATION_TYPES. */
export const ALERT_TYPES = [
  'summary.morning',
  'visits.unclosed',
  'shop.sync_failed',
  'shop.low_stock',
  'appointment.awaiting_approval',
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export function isAlertType(type: string): type is AlertType {
  return (ALERT_TYPES as readonly string[]).includes(type);
}

/**
 * The push of an automation feed row, in the user's language. A tap opens the page the feed row
 * opens: the day in the calendar, the visit, the shop or its Base settings.
 */
export function alertPushMessage(
  locale: Locale,
  notification: { type: AlertType; appointmentId: string | null; data: unknown; id?: string },
): PushMessage {
  const w = ALERT_WORDS[locale];
  const data = (notification.data ?? {}) as Partial<NotificationData>;
  const day = data.date ? `?date=${data.date}` : '';
  const calendar = `/${locale}/app/calendar${day}`;
  const tag = `${notification.type}:${data.locationId ?? ''}:${data.date ?? ''}`;
  switch (notification.type) {
    case 'summary.morning': {
      const s = data.summary;
      const body = [
        `${w.visits}: ${s?.visits ?? 0}`,
        // A specialist's own day lists the times; the salon's day — who works how much.
        data.staffName
          ? null
          : (s?.byStaff ?? []).map((row) => `${row.staffName} ${row.visits}`).join(', '),
        s?.newClients ? `${w.newClients}: ${s.newClients}` : null,
        data.products?.length ? `${w.prepare}: ${data.products.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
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
        body: visits
          .map((v) => [v.time, v.customerName, v.staffName].filter(Boolean).join(' '))
          .join(' · '),
        url: calendar,
        tag,
      };
    }
    case 'shop.sync_failed':
      return {
        title: w.syncFailedTitle,
        body: fill(w.syncFailedBody, {
          failures: data.failures ?? 2,
          code: data.errorCode ?? '',
        }),
        url: `/${locale}/app/shop/settings`,
        tag: `${notification.type}:${data.locationId ?? ''}`,
      };
    case 'shop.low_stock':
      return {
        title: fill(w.lowStockTitle, { name: data.productName ?? '' }),
        body: fill(w.lowStockBody, { stock: data.stock ?? 0, threshold: data.threshold ?? 0 }),
        url: `/${locale}/app/shop`,
        tag: `${notification.type}:${data.productId ?? ''}`,
      };
    case 'appointment.awaiting_approval': {
      const when = data.date ? `${data.date.slice(8, 10)}.${data.date.slice(5, 7)}` : '';
      return {
        title: w.approvalTitle,
        body: [
          [when, data.time].filter(Boolean).join(' '),
          data.customerName,
          data.serviceName,
          data.staffName,
          fill(w.approvalBody, { hours: data.waitingHours ?? 0 }),
        ]
          .filter(Boolean)
          .join(' · '),
        url: `${calendar}${notification.appointmentId ? `${day ? '&' : '?'}visit=${notification.appointmentId}` : ''}`,
        tag: notification.appointmentId ?? tag,
      };
    }
  }
}
