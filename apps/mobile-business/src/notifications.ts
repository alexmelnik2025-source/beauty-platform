import { clockText } from './american';
import type { BusinessApi, Locale, NotificationList } from './api';
import { addDays, calendarDate, DEFAULT_TIME_ZONE, isScheduleDate, salonFormatter } from './day';

/** The bell of the business app: what happened with visits, newest first — plain functions. */

export type Notice = NotificationList[number];

function noticeId(n: Notice | undefined): string | undefined {
  return typeof n?.id === 'string' && n.id.trim() ? n.id : undefined;
}

/** Only this salon's notifications (a person may work in several salons and organizations). */
export function noticesOfSalon(
  list: NotificationList,
  orgId: string,
  locationId: string,
): Notice[] {
  // Keep the first occurrence in server order, but never lose a confirmed read.
  const byId = new Map<string, Notice>();
  for (const n of list) {
    if (n?.organizationId !== orgId || n.data?.locationId !== locationId) continue;
    if (!noticeId(n)) continue;
    const first = byId.get(n.id);
    if (!first) byId.set(n.id, n);
    else if (n.read && !first.read) byId.set(n.id, { ...first, read: true });
  }
  return [...byId.values()];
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
  { unreadOnly = false, filter }: { unreadOnly?: boolean; filter?: { locationId: string } } = {},
): Promise<InboxPage> {
  // The shared session transport handles auth and cancellation for the existing cursor endpoint.
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (filter) query.set('locationId', filter.locationId);
  if (before) query.set('before', before);
  if (unreadOnly) query.set('unreadOnly', 'true');
  const page = await api['authed']<NotificationList>(
    'GET',
    `/v1/me/notifications?${query}`,
    undefined,
    signal,
  );
  // Keep the server cursor even if a legacy response includes other salons.
  const last = page.length === pageSize ? noticeId(page.at(-1)) : undefined;
  return {
    notices: noticesOfSalon(page, salon.orgId, salon.locationId),
    newestId: noticeId(page[0]),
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

/**
 * What the list shows as news. Visits not closed are the card above it (their state changes after
 * the reminder), and the plan of a day is of no use once the day is over. The server counts the
 * bell of a salon by the same rule.
 */
export function isNews(n: Notice, today: string): boolean {
  return n.type !== 'visits.unclosed' && (n.type !== 'summary.morning' || n.data.date === today);
}

export type NewsGroup = 'today' | 'yesterday' | 'earlier';
export type NewsRow =
  | { group: NewsGroup }
  | {
      notice: Notice;
      /** The hour it came, for older ones the date; empty when unknown. */
      arrived: string;
      first: boolean;
      last: boolean;
    };

/** The news by the salon's own days, a heading before each group; keeps the order (newest first). */
export function newsRows(
  notices: Notice[],
  today: string,
  timeZone: string,
  locale: Locale,
): NewsRow[] {
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  } as const;
  const format = salonFormatter(timeZone, options) ?? salonFormatter(DEFAULT_TIME_ZONE, options)!;
  const yesterday = addDays(today, -1);
  const groups: Record<NewsGroup, { notice: Notice; arrived: string }[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };
  for (const notice of notices) {
    if (!isNews(notice, today)) continue;
    const at = new Date(notice.createdAt ?? NaN);
    if (Number.isNaN(+at)) {
      groups.earlier.push({ notice, arrived: '' });
      continue;
    }
    const part = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
    const date = `${part.year}-${part.month}-${part.day}`;
    // A phone clock behind the server's must not file a new row under “earlier”.
    const group = date >= today ? 'today' : date === yesterday ? 'yesterday' : 'earlier';
    groups[group].push({
      notice,
      arrived:
        group === 'earlier' ? calendarDate(date, locale) : clockText(`${part.hour}:${part.minute}`),
    });
  }
  return (['today', 'yesterday', 'earlier'] as const).flatMap((group) => {
    const rows = groups[group];
    return rows.length
      ? [
          { group },
          ...rows.map((row, i) => ({ ...row, first: i === 0, last: i === rows.length - 1 })),
        ]
      : [];
  });
}

/**
 * The specialist's name in a row. `ownName`: undefined for owners and managers (every name is
 * shown), null for a specialist whose own name is not loaded yet. A specialist's rows are about
 * their own calendar; only a moved visit can have gone to a colleague, who is then named.
 */
export function shownStaff(n: Notice, ownName: string | null | undefined): string | undefined {
  const name = n.data.staffName;
  if (ownName === undefined) return name;
  const moved = n.type === 'appointment.rescheduled' && ownName !== null && name !== ownName;
  return moved ? name : undefined;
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
    typeof n.appointmentId === 'string' &&
    !!n.appointmentId.trim() &&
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
  | { screen: 'dailyReport'; date: string }
  | { screen: 'dailyReportSettings' }
  | { screen: 'stock' | 'orders' | 'shopSettings' | 'vouchers' | 'reviews' };

export function noticeDestination(n: Notice, canOpenShop: boolean): InboxDestination | null {
  if (opensVisit(n) && n.appointmentId) return { screen: 'visit', id: n.appointmentId };
  switch (n.type) {
    case 'settlement.reminder':
      return { screen: 'settlement', date: n.data.date };
    case 'summary.morning':
    case 'appointment.awaiting_approval':
      return { screen: 'day', date: n.data.date };
    case 'summary.daily':
      return typeof n.data.date === 'string' && isScheduleDate(n.data.date)
        ? { screen: 'dailyReport', date: n.data.date }
        : null;
    case 'shop.low_stock':
      return canOpenShop ? { screen: 'stock' } : null;
    case 'shop.order_new':
    case 'shop.order_cancelled':
      return canOpenShop ? { screen: 'orders' } : null;
    case 'review.new':
    case 'review.private':
      return { screen: 'reviews' };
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
