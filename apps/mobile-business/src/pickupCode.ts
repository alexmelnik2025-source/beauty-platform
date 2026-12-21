import type { ShippingOrder } from './api';

export const normalizeCode = (value: string) =>
  value.replace(/\s/g, '').replace(/^#/, '').toUpperCase();

export const isPickupCode = (value: string) => /^[A-F0-9]{8}$/.test(normalizeCode(value));

// A QR must be a complete ticket, never a URL or a code extracted from arbitrary text.
export const scannedPickupCode = (data: string) =>
  /^[0-9a-f]{8}$/i.test(data) ? data.toUpperCase() : undefined;

type Pickup = Pick<ShippingOrder, 'id' | 'status' | 'pickupAt'>;

// Include closed orders when checking uniqueness: a reused prefix must never open another ticket.
export function findPickup<T extends Pickup>(orders: T[], input: string) {
  if (!isPickupCode(input)) return;
  const code = normalizeCode(input);
  const matches = orders.filter((o) => o.pickupAt && o.id.slice(0, 8).toUpperCase() === code);
  return matches.length === 1 ? matches[0] : undefined;
}

export function matchPickup<T extends Pickup>(orders: T[], input: string) {
  const order = findPickup(orders, input);
  return order?.status === 'new' || order?.status === 'accepted' ? order : undefined;
}
