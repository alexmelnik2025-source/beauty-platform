import type { Prisma } from '../generated/prisma/client';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { MASTER_PICKS } from '../shop/master-picks';
import { REBOOK_REMINDER } from './rebook-reminder';
import { BIRTHDAY, nextBirthdayGift, WINBACK } from './rebook-reminder-campaigns';

/**
 * N13: a client gets at most one advertising message from a salon (all branches of the
 * organization) in 30 days — counting "Pora wrócić", "Pora na kolejną wizytę", "Dawno Cię nie
 * było", the products a specialist recommends, "Kup ponownie" and the birthday gift. The gift always goes; the
 * others wait for it when it is nearer than 30 days. A message in the way is sent later, never
 * lost. Messages about a visit, the bonus balance or a reply are not advertising.
 */
export const MARKETING_EVERY_DAYS = 30;
export const COMEBACK = 'client_comeback';
export const BUY_AGAIN = 'buy_again';
const WAITING = [COMEBACK, REBOOK_REMINDER, WINBACK, MASTER_PICKS, BUY_AGAIN];
const EVERY_MS = MARKETING_EVERY_DAYS * 86_400_000;

export const isMarketing = (type: string) => type === BIRTHDAY || WAITING.includes(type);

interface Hours {
  timezone: string;
  marketingFromHour: number;
  marketingToHour: number;
}

/** `at`, or the salon's next hour for such messages. */
export function withinHours(at: Date, hours: Hours): Date {
  const { date, minute } = instantToLocal(at.getTime(), hours.timezone);
  const from = hours.marketingFromHour * 60;
  if (minute >= from && minute < hours.marketingToHour * 60) return at;
  const day = minute < from ? date : addDays(date, 1);
  return new Date(zonedToInstant(day, from, hours.timezone));
}

const recipient = {
  id: true,
  organizationId: true,
  birthday: true,
  email: true,
  lastMarketingAt: true,
  lastMarketingId: true,
} as const;

/** When the message may go at the earliest, as it looks now; the sending checks it again. */
export async function earliestMarketing(
  db: Prisma.TransactionClient,
  customerId: string,
  location: Hours & { marketingRules: boolean },
  now: Date,
  rowId?: string,
): Promise<Date> {
  const customer = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: recipient,
  });
  let at = now;
  // A retry of the message that already took the client's turn keeps it.
  if (!rowId || customer.lastMarketingId !== rowId) {
    if (customer.lastMarketingAt)
      at = new Date(Math.max(at.getTime(), customer.lastMarketingAt.getTime() + EVERY_MS));
    const gift = await nextBirthdayGift(db, customer, MARKETING_EVERY_DAYS, now);
    if (gift && gift > at) at = gift;
  }
  return location.marketingRules ? withinHours(at, location) : at;
}

/** The limit is the salon's as a whole: one branch with the new messages is enough. */
async function hasLimit(
  db: Prisma.TransactionClient,
  location: { marketingRules: boolean; organizationId: string },
) {
  return (
    location.marketingRules ||
    (await db.location.count({
      where: { organizationId: location.organizationId, marketingRules: true },
    })) > 0
  );
}

/** When to put a message in the queue for: at once in a salon without the limit. */
export async function queueMarketingAt(
  db: Prisma.TransactionClient,
  customerId: string,
  location: Parameters<typeof earliestMarketing>[2] & { organizationId: string },
  now = new Date(),
): Promise<Date> {
  return (await hasLimit(db, location)) ? earliestMarketing(db, customerId, location, now) : now;
}

/**
 * Right before sending. Null: it may go, and the client's turn is taken by one conditional write,
 * so two messages at once cannot both pass. A date: not before then.
 */
export async function takeMarketingTurn(
  db: Prisma.TransactionClient,
  row: { id: string; type: string; payload: unknown },
  now = new Date(),
): Promise<Date | null> {
  const payload = row.payload as {
    appointmentId?: string;
    customerId?: string;
    locationId?: string;
  };
  const always = row.type === BIRTHDAY;
  // N65 has no visit: a product is bought without one too.
  const visit =
    always || row.type === BUY_AGAIN
      ? null
      : await db.appointment.findUnique({
          where: { id: payload.appointmentId },
          include: { location: true },
        });
  const customerId = visit?.customerId ?? payload.customerId;
  if (!customerId) return null;
  const location =
    row.type === BUY_AGAIN
      ? await db.location.findUnique({ where: { id: payload.locationId } })
      : visit?.location;
  const limited = location && (await hasLimit(db, location));
  if (!limited) {
    await db.$executeRaw`
      UPDATE customer SET last_marketing_at = ${now}, last_marketing_id = ${row.id}::uuid
      WHERE id = ${customerId}::uuid AND last_marketing_id IS DISTINCT FROM ${row.id}::uuid`;
    return null;
  }
  const at = await earliestMarketing(db, customerId, location, now, row.id);
  if (at > now) return at;
  const taken = await db.$executeRaw`
    UPDATE customer SET last_marketing_at = ${now}, last_marketing_id = ${row.id}::uuid
    WHERE id = ${customerId}::uuid AND (last_marketing_id = ${row.id}::uuid
      OR last_marketing_at IS NULL OR last_marketing_at <= ${new Date(now.getTime() - EVERY_MS)})`;
  if (taken) return null;
  // Another message took the turn this very moment.
  const next = await earliestMarketing(db, customerId, location, now, row.id);
  return next > now ? next : new Date(now.getTime() + 60_000);
}
