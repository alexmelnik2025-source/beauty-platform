import type { ShippingOrder } from './api';

export const normalizeCode = (value: string) => value.replace(/[\s#]/g, '').toUpperCase();

// Only search this location's open pickup list. Never choose between colliding prefixes.
export function matchPickup<T extends Pick<ShippingOrder, 'id' | 'status' | 'pickupAt'>>(
  orders: T[],
  input: string,
) {
  const code = normalizeCode(input);
  if (!/^[A-F0-9]{8}$/.test(code)) return;
  const matches = orders.filter(
    (o) =>
      o.pickupAt &&
      (o.status === 'new' || o.status === 'accepted') &&
      o.id.slice(0, 8).toUpperCase() === code,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
