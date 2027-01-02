import type { Location, ShopOrder } from '../generated/prisma/client';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';

/** Keep the salon's wall time across clock changes, including sub-minute order timestamps. */
export function expiresAt(
  start: Date,
  { timezone, shopReservationDays }: Pick<Location, 'timezone' | 'shopReservationDays'>,
): number {
  const { date, minute } = instantToLocal(start.getTime(), timezone);
  return (
    zonedToInstant(addDays(date, shopReservationDays), minute, timezone) +
    start.getUTCSeconds() * 1000 +
    start.getUTCMilliseconds()
  );
}

type Policy = Pick<Location, 'timezone' | 'shopReservationDays'>;

export function pickupReminderAt(start: Date, location: Policy): number {
  return expiresAt(start, { ...location, shopReservationDays: location.shopReservationDays - 1 });
}

export function orderAction(
  order: Pick<ShopOrder, 'pickupAt' | 'createdAt' | 'status' | 'remindedFor'>,
  location: Policy,
  now: Date,
) {
  const { pickupAt, createdAt, status, remindedFor } = order;
  if (status !== 'new' && !(pickupAt && status === 'accepted')) return null;
  const deadline = new Date(expiresAt(pickupAt ?? createdAt, location));
  if (now >= deadline) return { kind: 'cancel' as const };
  if (pickupAt) {
    if (
      now.getTime() < pickupReminderAt(pickupAt, location) ||
      remindedFor?.getTime() === deadline.getTime()
    )
      return null;
    return { kind: 'pickup' as const, deadline, claim: deadline };
  }
  // The seller gets one full day, even across a clock change.
  if (remindedFor || now.getTime() - createdAt.getTime() < 86_400_000) return null;
  return { kind: 'courier' as const, deadline, claim: createdAt };
}
