import { useEffect, useState } from 'react';
import type { BusinessApi, ShippingOrder, ShopOrders } from '../api';
import { screenRead } from '../network';
import { shippingDone } from '../shipping';
import { SalonReadCache } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { reservations, validOrderContents } from './ShippingOrderRow';

/** The orders of one salon: the list and the number on the shop's tile share these reads. */
export const shippingCache = new SalonReadCache<ShippingOrder[]>();

function validDate(value: unknown) {
  return value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}

function validCurrency(value: unknown) {
  return typeof value === 'string' && /^[a-z]{3}$/i.test(value);
}

export function validShippingOrder(row: ShippingOrder) {
  return (
    typeof row?.id === 'string' &&
    !!row.id.trim() &&
    typeof row.name === 'string' &&
    ['new', 'accepted', 'shipped', 'delivered', 'cancelled'].includes(row.status) &&
    validCurrency(row.currency) &&
    validOrderContents(row) &&
    [row.pickupAt, row.createdAt, row.deliveredAt, row.cancelledAt].every(validDate)
  );
}

const scopeOf = (salon: SalonChoice) => salon.orgId + '/' + salon.locationId;

export function readReservations(
  api: BusinessApi,
  salon: SalonChoice,
  status: 'open' | 'done',
  signal: AbortSignal,
): Promise<ShopOrders> {
  return reservations[status].read(
    salon,
    async () => {
      const result = await api.shopOrders(salon.orgId, salon.locationId, status, signal);
      if (
        !Array.isArray(result?.orders) ||
        !validCurrency(result.currency ?? salon.currency) ||
        result.orders.some(
          (row) =>
            typeof row?.id !== 'string' ||
            !row.id.trim() ||
            ((row.canHandOver || row.canCancel || row.saleId) &&
              (typeof row.appointmentId !== 'string' || !row.appointmentId.trim())) ||
            (row.clientName != null && typeof row.clientName !== 'string') ||
            !Number.isFinite(row.totalGrosze) ||
            !validDate(row.visitDate) ||
            !validDate(row.updatedAt),
        )
      )
        throw new Error('Invalid visit orders');
      return result;
    },
    scopeOf(salon),
    signal,
  );
}

export function readShipping(
  api: BusinessApi,
  salon: SalonChoice,
  signal: AbortSignal,
): Promise<ShippingOrder[]> {
  return shippingCache.read(
    salon,
    async () => {
      const { orders } = await api.shippingOrders(salon.orgId, salon.locationId, signal);
      if (!Array.isArray(orders) || !orders.every(validShippingOrder))
        throw new Error('Invalid shipping orders');
      return orders;
    },
    scopeOf(salon),
    signal,
  );
}

/** Orders, not pieces: what the client ordered together is one thing to hand over. */
export function openOrderCount(visits: ShopOrders, shipping: readonly ShippingOrder[]) {
  return (
    (visits.openCount ?? visits.orders.length) + shipping.filter((row) => !shippingDone(row)).length
  );
}

/** How many orders are waiting; undefined while it is unknown — the shop works without it. */
export function useOrderCount(api: BusinessApi, salon: SalonChoice, enabled: boolean) {
  const [attempt, retry] = useState(0);
  const [count, setCount] = useState<number>();
  useEffect(() => {
    if (!enabled) return;
    const read = screenRead(() => retry((n) => n + 1));
    Promise.all([
      readReservations(api, salon, 'open', read.signal),
      readShipping(api, salon, read.signal),
    ]).then(
      ([visits, shipping]) => {
        if (!read.signal.aborted) setCount(openOrderCount(visits, shipping));
      },
      () => {
        if (!read.signal.aborted) setCount(undefined);
      },
    );
    return () => read.abort();
  }, [api, salon, enabled, attempt]);
  return count;
}
