import type { components, paths } from '@beauty/api-client';
import { sellerKey, type StockItem } from './market/catalog';
import { ApiError, type ShippingOrder } from '../api';
import { API_URL } from '../config';
import { parseInstant } from '../format';
import { tokenStore } from '../storage';

export type Schedule = components['schemas']['PickupSchedule'];
type PickupRequest =
  paths['/v1/client/locations/{slug}/shop/pickups']['post']['requestBody']['content']['application/json'];

export function pickupGroups(items: StockItem[]) {
  const groups = new Map<string, StockItem[]>();
  for (const item of items) {
    const offer = item.offers[0];
    if (!offer) continue;
    // The order API rejects mixing Market offer ids and salon product ids.
    const key = sellerKey(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return groups;
}

const media = 'application/vnd.beauty.ticket+json';
export type Ticket = Omit<ShippingOrder, 'items'> & {
  salonSlug?: string;
  salonAddress?: string;
  editToken?: string;
  statusToken?: string;
  items: (ShippingOrder['items'][number] & { photoId?: string | null; brand?: string | null })[];
};
const pickupPath = (slug: string, scope: string) =>
  scope + '/locations/' + encodeURIComponent(slug) + '/shop/pickups';
/** One request of the shop's order screens, outside ClientApi. */
export async function request<T>(path: string, init: RequestInit) {
  const response = await fetch(API_URL + '/v1/' + path, init);
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new ApiError(response.status, response.statusText, result?.error?.code);
  }
  return (await response.json()) as T;
}

function validSchedule(schedule: Schedule) {
  if (typeof schedule?.timezone !== 'string' || !Array.isArray(schedule.days)) return false;
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: schedule.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }

  // The picker shows local labels but submits the instant. Both must refer to the same slot.
  return schedule.days.every(
    (day) =>
      Array.isArray(day?.slots) &&
      typeof day.date === 'string' &&
      Number.isFinite(parseInstant(day.date + 'T00:00:00Z')) &&
      day.slots.every((slot) => {
        const instant = parseInstant(slot?.pickupAt);
        if (!Number.isFinite(instant) || instant % 60_000 !== 0) return false;
        const parts = Object.fromEntries(
          clock.formatToParts(instant).map((p) => [p.type, p.value]),
        );
        return (
          day.date === `${parts.year}-${parts.month}-${parts.day}` &&
          slot.time === `${parts.hour}:${parts.minute}`
        );
      }),
  );
}

export async function pickupSchedule(slug: string, signal: AbortSignal) {
  const schedule = await request<Schedule>(pickupPath(slug, 'public'), { signal });
  if (!validSchedule(schedule)) throw new ApiError(502, 'Invalid pickup schedule');
  return schedule;
}

function validOrder(order: Ticket) {
  return (
    typeof order?.id === 'string' &&
    order.id.trim().length > 0 &&
    Array.isArray(order.items) &&
    order.items.every(
      (item) =>
        typeof item?.name === 'string' && Number.isInteger(item.quantity) && item.quantity > 0,
    )
  );
}

function validPickupTime({ pickupAt, pickupTimezone }: Ticket) {
  if (!pickupAt || !Number.isFinite(parseInstant(pickupAt)) || typeof pickupTimezone !== 'string')
    return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: pickupTimezone });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

export async function orderPickup(
  slug: string,
  body: PickupRequest,
  key: string,
  guest?: { email: string; code: string },
) {
  const token = guest ? null : await tokenStore.get();
  if (!guest && !token) throw new ApiError(401, 'Sign in again');
  const ticket = await request<Ticket>(pickupPath(slug, guest ? 'public' : 'client'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: media,
      'idempotency-key': key,
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({ ...body, ...guest }),
  });
  // As with truncated JSON, the write may have succeeded. Keep the retry key.
  if (
    !validOrder(ticket) ||
    !ticket.items.length ||
    !validPickupTime(ticket) ||
    parseInstant(ticket.pickupAt!) !== parseInstant(body.pickupAt) ||
    (ticket.paymentMethod !== undefined && ticket.paymentMethod !== 'at_salon') ||
    typeof ticket.currency !== 'string' ||
    !ticket.currency.trim() ||
    !Number.isSafeInteger(ticket.totalGrosze) ||
    ticket.totalGrosze < 0 ||
    ticket.items.some(
      (item) =>
        !item.name.trim() ||
        (item.unitPriceGrosze !== undefined &&
          (!Number.isSafeInteger(item.unitPriceGrosze) || item.unitPriceGrosze < 0)),
    )
  )
    throw new SyntaxError('Invalid pickup ticket');
  return ticket;
}

export async function clientHeaders() {
  const token = await tokenStore.get();
  if (!token) throw new ApiError(401, 'Sign in again');
  return { authorization: 'Bearer ' + token, accept: media };
}

// Market can remount on tab changes. Keep only the latest session's successful read.
let snapshot: { authorization: string; until: number; orders: Ticket[] } | undefined;
let revision = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
export function invalidateOrders() {
  revision++;
  clearTimeout(expiry);
  snapshot = undefined;
}

export async function marketOrders(signal: AbortSignal, cache?: { ttl: number; force?: boolean }) {
  const headers = await clientHeaders();
  if (
    cache &&
    !cache.force &&
    snapshot?.authorization === headers.authorization &&
    Date.now() < snapshot.until
  )
    return { orders: snapshot.orders };
  invalidateOrders();
  const readRevision = revision;
  const response = await request<{ orders: Ticket[] }>('client/shop/orders', {
    signal,
    headers,
  });
  if (!Array.isArray(response?.orders) || response.orders.some((o) => !validOrder(o)))
    throw new ApiError(502, 'Invalid order list');
  if (cache && !signal.aborted && readRevision === revision) {
    snapshot = {
      authorization: headers.authorization,
      orders: response.orders,
      until: Date.now() + cache.ttl,
    };
    expiry = setTimeout(invalidateOrders, cache.ttl);
  }
  return response;
}

export async function editPickup(
  order: Ticket,
  edit: { pickupAt: string } | { status: 'cancelled' },
  signal: AbortSignal,
) {
  const headers: Record<string, string> = order.editToken
    ? { 'x-pickup-token': order.editToken }
    : await clientHeaders();
  const scope = order.editToken ? 'public' : 'client';
  const updated = await request<Ticket>(scope + '/shop/pickups/' + encodeURIComponent(order.id), {
    method: 'PATCH',
    signal,
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(edit),
  });
  const result = { ...order, ...updated };
  const confirmed =
    'status' in edit
      ? updated?.status === edit.status
      : !!updated?.pickupAt && parseInstant(updated.pickupAt) === parseInstant(edit.pickupAt);
  // An ambiguous PATCH must be reconciled before the next attempt.
  if (!confirmed || result.id !== order.id || !validOrder(result) || !validPickupTime(result))
    throw new SyntaxError('Invalid pickup update');
  return result;
}

// Preserve private ticket fields when the public status view omits them.
export async function refreshGuest(order: Ticket, signal: AbortSignal) {
  if (!order.statusToken) return order;
  const latest = await request<ShippingOrder>(
    'public/shop/orders/' + encodeURIComponent(order.statusToken),
    { signal },
  );
  if (
    typeof latest?.status !== 'string' ||
    !latest.status.trim() ||
    (latest.id !== undefined && latest.id !== order.id)
  )
    throw new ApiError(502, 'Invalid pickup status');
  const result = {
    ...order,
    status: latest.status,
    carrier: latest.carrier ?? order.carrier,
    trackingNumber: latest.trackingNumber ?? order.trackingNumber,
    deliveredAt: latest.deliveredAt ?? order.deliveredAt,
    cancelledAt: latest.cancelledAt ?? order.cancelledAt,
    pickupAt: latest.pickupAt ?? order.pickupAt,
    pickupTimezone: latest.pickupTimezone ?? order.pickupTimezone,
  };
  if ((result.paymentMethod === 'at_salon' || result.pickupAt) && !validPickupTime(result))
    throw new ApiError(502, 'Invalid pickup time');
  return result;
}
