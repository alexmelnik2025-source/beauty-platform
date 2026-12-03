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
): Promise<InboxPage> {
  // The shared session transport handles auth and cancellation for the existing cursor endpoint.
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (before) query.set('before', before);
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

/** "booked" | "created" | "rescheduled" | "cancelled" — the key of the text in the dictionary. */
export function noticeKind(n: Notice): 'booked' | 'created' | 'rescheduled' | 'cancelled' {
  return n.type.slice('appointment.'.length) as 'booked' | 'created' | 'rescheduled' | 'cancelled';
}

/** The visit card can be opened for everything except a cancelled visit. */
export function opensVisit(n: Notice): boolean {
  return (
    typeof n.appointmentId === 'string' &&
    n.appointmentId.trim().length > 0 &&
    n.type !== 'appointment.cancelled'
  );
}

/** "99+" on the bell for big numbers, nothing for 0. */
export function badge(unread: number): string {
  if (unread <= 0) return '';
  return unread > 99 ? '99+' : String(unread);
}
