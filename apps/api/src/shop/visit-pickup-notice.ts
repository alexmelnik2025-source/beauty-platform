import type { Prisma } from '../generated/prisma/client';
import type { ClientPushNotice } from '../client-push/client-push.service';
import { formatWhen } from '../booking/booking-templates';
import { expiresAt } from './order-deadline';
import { orderPushText, orderSubject } from './order-texts';

export const VISIT_PICKUP = 'visit_pickup_order';
export type VisitPickupPayload = { reservationId: string; deadline: number | null };

// Visit pickups have no ShopOrder or status link. Keep only the reservation id and deadline
// in the visit outbox, which already handles push, retries and deduplication keys.
export async function queueVisitPickups(
  db: Prisma.TransactionClient,
  notices: VisitPickupPayload[],
) {
  if (!notices.length) return;
  await db.notificationOutbox.createMany({
    data: notices.map((payload) => ({
      type: VISIT_PICKUP,
      dedupeKey:
        VISIT_PICKUP + ':' + payload.reservationId + ':' + (payload.deadline ?? 'cancelled'),
      payload,
    })),
    skipDuplicates: true,
  });
}

export async function visitPickupNotice(db: Prisma.TransactionClient, payload: VisitPickupPayload) {
  const row = await db.productReservation.findUnique({
    where: { id: payload.reservationId },
    select: {
      status: true,
      name: true,
      quantity: true,
      afterVisitPickup: true,
      createdAt: true,
      location: {
        select: { name: true, timezone: true, shopReservationDays: true, organizationId: true },
      },
      appointment: {
        select: {
          status: true,
          locale: true,
          customer: { select: { email: true, anonymizedAt: true, organizationId: true } },
        },
      },
    },
  });
  if (!row?.afterVisitPickup || row.appointment.status !== 'completed') return null;
  const { customer, locale } = row.appointment;
  if (
    !customer?.email ||
    customer.anonymizedAt ||
    customer.organizationId !== row.location.organizationId
  )
    return null;
  const deadline = payload.deadline === null ? null : new Date(payload.deadline);
  if (deadline) {
    if (
      row.status !== 'reserved' ||
      deadline.getTime() <= Date.now() ||
      expiresAt(row.createdAt, row.location) !== deadline.getTime()
    )
      return null;
  } else if (row.status !== 'expired' && row.status !== 'cancelled') return null;
  const subject = orderSubject(locale, row.location.timezone, deadline ? 'pickup' : 'cancelled');
  const text = [
    row.location.name,
    row.name + ' ×' + row.quantity,
    subject,
    deadline && formatWhen(deadline, row.location.timezone, locale),
  ]
    .filter(Boolean)
    .join('\n');
  const push: ClientPushNotice = {
    email: customer.email,
    locale,
    type: deadline ? 'order_pickup_reminder' : 'order_cancelled',
    text: (lang) => orderPushText(lang, row.location, '', deadline),
  };
  return { push, mail: { to: customer.email, subject, text, lang: locale } };
}
