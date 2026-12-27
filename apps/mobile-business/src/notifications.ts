import type { BusinessApi, NotificationList } from './api';

/** The bell of the business app: what happened with visits, newest first — plain functions. */

export type Notice = NotificationList[number];

/** Only this salon's notifications (a person may work in several salons and organizations). */
export function noticesOfSalon(
  list: NotificationList,
  orgId: string,
  locationId: string,
): Notice[] {
  return list.filter((n) => n?.organizationId === orgId && n.data?.locationId === locationId);
}

export interface InboxPage {
  notices: Notice[];
  newestId?: string;
  before?: string;
}

const pageSize = 100;

export async function readInboxPage(
  api: BusinessApi,
  salon: { orgId: string; locationId: string },
  before?: string,
  signal?: AbortSignal,
  unreadOnly = false,
): Promise<InboxPage> {
  // The shared session transport handles auth and cancellation for the existing cursor endpoint.
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (before) query.set('before', before);
  if (unreadOnly) query.set('unreadOnly', 'true');
  const page = await api['authed']<NotificationList>(
    'GET',
    `/v1/me/notifications?${query}`,
    undefined,
    signal,
  );
  // The server pages across all salons. Its last row can belong to a different salon.
  const last = page.length === pageSize ? page.at(-1)?.id : undefined;
  return {
    notices: noticesOfSalon(page, salon.orgId, salon.locationId),
    newestId: page[0]?.id,
    before: last !== before ? last : undefined,
  };
}

export function appendInboxPage(current: InboxPage, older: InboxPage): InboxPage {
  const seen = new Set(current.notices.map((item) => item.id));
  const notices = preserveReadReceipts(current.notices, older.notices);
  for (const item of older.notices) {
    if (!seen.has(item.id)) {
      notices.push(item);
      seen.add(item.id);
    }
  }
  return { notices, newestId: current.newestId, before: older.before };
}

/** Read receipts are permanent. A list response may predate a successful mark-read request. */
export function preserveReadReceipts(incoming: Notice[], shown: Notice[]): Notice[] {
  const readIds = new Set(shown.filter((item) => item.read).map((item) => item.id));
  return incoming.map((item) =>
    !item.read && readIds.has(item.id) ? { ...item, read: true } : item,
  );
}

/** Legacy appointment rows display the source, local time and visit details. */
export function noticeKind(n: Notice) {
  switch (n.type) {
    case 'appointment.booked':
      return 'booked';
    case 'appointment.created':
      return 'created';
    case 'appointment.rescheduled':
      return 'rescheduled';
    case 'appointment.cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

export function opensVisit(n: Notice): boolean {
  return (
    !!n.appointmentId?.trim() &&
    (n.type === 'appointment.booked' ||
      n.type === 'appointment.created' ||
      n.type === 'appointment.rescheduled' ||
      n.type === 'appointment.product_added' ||
      n.type === 'appointment.awaiting_approval')
  );
}

export type InboxDestination =
  | { screen: 'visit'; id: string }
  | { screen: 'settlement'; date: string }
  | { screen: 'day'; date: string }
  | { screen: 'stock' | 'orders' | 'shopSettings' | 'vouchers' };

export function noticeDestination(n: Notice, canOpenShop: boolean): InboxDestination | null {
  if (opensVisit(n) && n.appointmentId) return { screen: 'visit', id: n.appointmentId };
  switch (n.type) {
    case 'settlement.reminder':
      return { screen: 'settlement', date: n.data.date };
    case 'visits.unclosed': {
      const visits = n.data.visits;
      if (visits?.length === 1 && visits[0]?.appointmentId)
        return { screen: 'visit', id: visits[0].appointmentId };
      return { screen: 'day', date: n.data.date };
    }
    case 'summary.morning':
    case 'appointment.awaiting_approval':
      return { screen: 'day', date: n.data.date };
    case 'shop.low_stock':
      return canOpenShop ? { screen: 'stock' } : null;
    case 'shop.order_new':
    case 'shop.order_cancelled':
      return canOpenShop ? { screen: 'orders' } : null;
    case 'voucher.order_new':
      return { screen: 'vouchers' };
    case 'shop.sync_failed':
      return canOpenShop ? { screen: 'shopSettings' } : null;
    default:
      return null;
  }
}

/** "99+" on the bell for big numbers, nothing for 0. */
export function badge(unread: number): string {
  if (unread <= 0) return '';
  return unread > 99 ? '99+' : String(unread);
}
