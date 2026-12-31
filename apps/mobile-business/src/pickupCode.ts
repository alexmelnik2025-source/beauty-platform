import type { ShippingOrder } from './api';

export const normalizeCode = (value: string) =>
  value
    .replace(/\s/g, '')
    .replace(/^#/, '')
    .replace(/[a-f]/g, (digit) => digit.toUpperCase());

export const isPickupCode = (value: string) => /^[A-F0-9]{8}$/.test(normalizeCode(value));

// A QR must be a complete ticket, never a URL or a code extracted from arbitrary text.
export const scannedPickupCode = (data: unknown) =>
  typeof data === 'string' && /^[0-9a-f]{8}$/i.test(data) ? data.toUpperCase() : undefined;

type Pickup = Pick<ShippingOrder, 'id' | 'status' | 'pickupAt'>;

// Include closed orders when checking uniqueness: a reused prefix must never open another ticket.
export function findPickup<T extends Pickup>(orders: T[], input: string) {
  if (!Array.isArray(orders) || !isPickupCode(input)) return;
  const code = normalizeCode(input);
  let match: T | undefined;
  for (const order of orders) {
    if (!order) return;
    if (!order.pickupAt) continue;
    // An unreadable id prevents confirming that the ticket is unique.
    if (typeof order.id !== 'string' || !/^[0-9a-f]{8}/i.test(order.id)) return;
    if (order.id.slice(0, 8).toUpperCase() !== code) continue;
    if (match || typeof order.pickupAt !== 'string' || !Number.isFinite(Date.parse(order.pickupAt)))
      return;
    match = order;
  }
  return match;
}

export function matchPickup<T extends Pickup>(orders: T[], input: string) {
  const order = findPickup(orders, input);
  return order?.status === 'new' || order?.status === 'accepted' ? order : undefined;
}
