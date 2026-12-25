import type { PromoRequest } from './promo.schemas';
import type { Appointment, Prisma, PromoCode } from '../generated/prisma/client';
import { normalizePromoCode, promoError, promoStatus } from '../scheduling/promo-codes';
import type { HappyHoursService } from '../scheduling/happy-hours';
import type { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import type { BonusVisit } from '../loyalty/salon-bonuses';
import { versionConflict } from './appointment-writer';

type Visit = Appointment & { location: { timezone: string; id: string; currency: string } };
type Tx = Prisma.TransactionClient;

export function promoSnapshotFields(a: Visit) {
  return a.promoCodeText
    ? {
        promoCode: {
          code: a.promoCodeText,
          currency: a.location.currency,
          percent: a.promoPercent,
          discountGrosze: a.promoDiscountGrosze,
        },
      }
    : {};
}

export const clearPromo = {
  promoCodeId: null,
  promoCodeText: null,
  promoDiscountGrosze: 0,
  promoPercent: null,
};

export function promoAmount(p: PromoCode, visit: Visit) {
  if (promoStatus(p, visit.location.timezone) !== 'active') throw promoError('EXPIRED');
  if (p.serviceIds.length && !p.serviceIds.includes(visit.serviceId))
    throw promoError('NOT_FOR_SERVICE');
  // Happy hours are already reflected in priceGrosze. Always compare against the original price.
  const priceGrosze = visit.listPriceGrosze ?? visit.priceGrosze;
  const discountGrosze = Math.min(
    priceGrosze,
    p.amountGrosze ?? Math.floor((priceGrosze * p.percent!) / 100),
  );
  return {
    code: p.code,
    currency: visit.location.currency,
    percent: p.percent,
    priceGrosze,
    discountGrosze,
    totalGrosze: priceGrosze - discountGrosze,
  };
}

async function resolvePromo(db: Tx, visit: Visit, input: PromoRequest, lock: boolean) {
  const locationId = visit.locationId;
  const code = normalizePromoCode(input.code);
  // Serialize redemption with edits and stops. A quote never claims the code.
  if (lock)
    await db.$executeRaw`SELECT id FROM promo_code WHERE location_id=${locationId}::uuid AND code=${code} FOR UPDATE`;
  const promo = await db.promoCode.findUnique({ where: { locationId_code: { locationId, code } } });
  if (!promo) throw promoError('NOT_FOUND');
  const quote = promoAmount(promo, visit);
  if (
    visit.customerId &&
    (await db.appointment.findFirst({
      where: {
        promoCodeId: promo.id,
        customerId: visit.customerId,
        status: { not: 'cancelled' },
        id: { not: visit.id },
      },
      select: { id: true },
    }))
  )
    throw promoError('USED');
  if (quote.totalGrosze >= visit.priceGrosze - visit.discountGrosze)
    throw promoError('BETTER_DISCOUNT');
  if (input.expectedTotalGrosze !== undefined && input.expectedTotalGrosze !== quote.totalGrosze)
    throw promoError('PRICE_CHANGED');
  return { promo, quote };
}

export async function quotePromo(db: Tx, visit: Visit, code: string) {
  return (await resolvePromo(db, visit, { code }, false)).quote;
}

export async function promoFields(tx: Tx, visit: Visit, input: PromoRequest) {
  const { promo, quote } = await resolvePromo(tx, visit, input, true);
  return {
    promoCodeId: promo.id,
    promoCodeText: promo.code,
    promoDiscountGrosze: quote.discountGrosze,
    promoPercent: quote.percent,
    discountGrosze: quote.discountGrosze,
    priceGrosze: quote.priceGrosze,
    happyHourPercent: null,
    listPriceGrosze: null,
    replacedHappyHourPercent: visit.happyHourPercent ?? visit.replacedHappyHourPercent,
    tierDiscountGrosze: 0,
    tierName: null,
    tierDiscountPercent: null,
  };
}

export async function applyPromo(tx: Tx, visit: Visit, input: PromoRequest) {
  if (visit.promoCodeText === normalizePromoCode(input.code)) return;
  const data = await promoFields(tx, visit, input);
  const updated = await tx.appointment.updateMany({
    where: {
      id: visit.id,
      version: visit.version,
      status: 'confirmed',
      paidAt: null,
      bonusServiceGrosze: 0,
    },
    data: { ...data, version: { increment: 1 } },
  });
  if (!updated.count) throw versionConflict();
  // Return displaced personal coupons in the same transaction, including stacked legacy visits.
  await tx.loyaltyCoupon.updateMany({
    where: { usedAppointmentId: visit.id, status: 'used' },
    data: {
      status: 'active',
      usedAppointmentId: null,
      usedAt: null,
      discountGrosze: null,
      version: { increment: 1 },
    },
  });
  return data;
}

/**
 * A visit booked with a code can always be moved: the discount saved at booking stays, whatever
 * happened to the code since. Only better happy hours at the new time take its place (never both),
 * and the client may then use the code again.
 */
export async function recheckMovedPromo(
  tx: Tx,
  visit: Visit & BonusVisit,
  staffId: string,
  start: number,
  hours: HappyHoursService,
  ledger: LoyaltyLedger,
) {
  if (!visit.promoCodeId) return;
  const price = await hours.priceFor(tx, visit.location, {
    staffId,
    serviceId: visit.serviceId,
    start,
    listPriceGrosze: visit.priceGrosze,
    ...(visit.source === 'online' ? { bookedOnlineAt: Date.now() } : {}),
  });
  if (price.priceGrosze >= visit.priceGrosze - visit.discountGrosze) {
    // The code stays; what may come back after it are the happy hours of the new time.
    await tx.appointment.update({
      where: { id: visit.id },
      data: { replacedHappyHourPercent: price.happyHourPercent },
    });
    return;
  }
  const data = { ...price, ...clearPromo, discountGrosze: 0, replacedHappyHourPercent: null };
  await tx.appointment.update({ where: { id: visit.id }, data });
  await ledger.repriceReservation(tx, visit, data);
}
