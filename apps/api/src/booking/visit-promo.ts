import type { PromoRequest } from './promo.schemas';
import type { Appointment, Prisma, PromoCode } from '../generated/prisma/client';
import {
  countedPromoVisits,
  normalizePromoCode,
  promoError,
  promoStatus,
} from '../scheduling/promo-codes';
import type { HappyHoursService } from '../scheduling/happy-hours';
import type { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import type { BonusVisit } from '../loyalty/salon-bonuses';
import { usesBonuses } from '../loyalty/bonus-currency';
import { activeReferral } from '../loyalty/referral';
import { versionConflict } from './appointment-writer';

type Visit = Appointment & {
  location: { timezone: string; id: string; currency: string; organizationId: string };
};
type Tx = Prisma.TransactionClient;

export function promoSnapshotFields(a: Visit) {
  return a.promoCodeText
    ? {
        promoCode: {
          code: a.promoCodeText,
          currency: a.location.currency,
          percent: a.promoPercent,
          discountGrosze: a.promoDiscountGrosze,
          ...(a.referralRewardGrosze !== null ? { referral: true } : {}),
        },
      }
    : {};
}

export const clearPromo = {
  promoCodeId: null,
  promoCodeText: null,
  promoDiscountGrosze: 0,
  promoPercent: null,
  referralCodeId: null,
  referralRewardGrosze: null,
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

/**
 * "Only for the first visit": the client has another visit in this company (any location) that is
 * not cancelled, past or upcoming. The client is the card the booking attaches the visit to (found
 * by email) and any other card of the company with the same phone number, as the salon may have
 * booked the earlier visits itself by phone.
 */
async function hasOtherVisit(db: Tx, visit: Visit) {
  const card = await db.customer.findUnique({
    where: { id: visit.customerId! },
    select: { organizationId: true, phone: true },
  });
  if (!card) return false;
  const other = await db.appointment.findFirst({
    where: {
      id: { not: visit.id },
      status: { in: ['confirmed', 'completed', 'no_show'] },
      customer: {
        organizationId: card.organizationId,
        OR: [{ id: visit.customerId! }, ...(card.phone ? [{ phone: card.phone }] : [])],
      },
    },
    select: { id: true },
  });
  return other !== null;
}

async function resolvePromo(db: Tx, visit: Visit, input: PromoRequest, lock: boolean) {
  const locationId = visit.locationId;
  const code = normalizePromoCode(input.code);
  // Serialize redemption with edits and stops. A quote never claims the code.
  if (lock)
    await db.$executeRaw`SELECT id FROM promo_code WHERE location_id=${locationId}::uuid AND code=${code} FOR UPDATE`;
  const promo = await db.promoCode.findUnique({ where: { locationId_code: { locationId, code } } });
  if (!promo) return resolveReferral(db, visit, input, code, lock);
  const quote = promoAmount(promo, visit);
  const uses = {
    ...countedPromoVisits(),
    promoCodeId: promo.id,
    id: { not: visit.id },
  } as const;
  if (
    promo.oncePerClient &&
    visit.customerId &&
    (await db.appointment.findFirst({
      where: { ...uses, customerId: visit.customerId },
      select: { id: true },
    }))
  )
    throw promoError('USED');
  if (promo.firstVisitOnly && visit.customerId && (await hasOtherVisit(db, visit)))
    throw promoError('FIRST_VISIT_ONLY');
  if (promo.maxUses !== null && (await db.appointment.count({ where: uses })) >= promo.maxUses)
    throw promoError('USED_UP');
  if (quote.totalGrosze >= visit.priceGrosze - visit.discountGrosze)
    throw promoError('BETTER_DISCOUNT');
  if (input.expectedTotalGrosze !== undefined && input.expectedTotalGrosze !== quote.totalGrosze)
    throw promoError('PRICE_CHANGED');
  return { quote, link: { promoCodeId: promo.id, ...NO_REFERRAL } };
}

const NO_REFERRAL = { referralCodeId: null, referralRewardGrosze: null } as {
  referralCodeId: string | null;
  referralRewardGrosze: number | null;
};

/**
 * "Refer a friend": a code that is not a promo code of the salon may be a client's personal code.
 * It gives the salon's discount on the service to a client with no other visit here that is not
 * cancelled (the same rule as "only for the first visit" above, so once), never to its owner. It
 * does not add to another discount: the better one stays. Who the code belongs to is never told.
 */
async function resolveReferral(
  db: Tx,
  visit: Visit,
  input: PromoRequest,
  code: string,
  lock: boolean,
) {
  const { organizationId } = visit.location;
  const referral = await db.referralCode.findUnique({
    where: { organizationId_code: { organizationId, code } },
    select: { id: true, customerId: true, customer: { select: { phone: true } } },
  });
  // A branch outside the currency of the bonuses (bonusCurrency) gives no reward, so no code.
  const terms =
    referral && (await usesBonuses(db, visit.location))
      ? await activeReferral(db, organizationId)
      : null;
  if (!referral || !terms) throw promoError('NOT_FOUND');
  const priceGrosze = visit.listPriceGrosze ?? visit.priceGrosze;
  const discountGrosze = Math.floor((priceGrosze * terms.friendPercent) / 100);
  const quote = {
    code,
    currency: visit.location.currency,
    percent: terms.friendPercent,
    priceGrosze,
    discountGrosze,
    totalGrosze: priceGrosze - discountGrosze,
    referral: true,
  };
  if (visit.customerId) {
    if (referral.customerId === visit.customerId) throw promoError('OWN_CODE');
    // Two first bookings of one client at the same moment: the second waits and sees the first.
    if (lock)
      await db.$executeRaw`SELECT id FROM customer WHERE id=${visit.customerId}::uuid FOR NO KEY UPDATE`;
    const card = await db.customer.findUnique({
      where: { id: visit.customerId },
      select: { phone: true },
    });
    // The owner's second card (another email, the same phone) is still the owner.
    if (card?.phone && card.phone === referral.customer.phone) throw promoError('OWN_CODE');
    if (await hasOtherVisit(db, visit)) throw promoError('FIRST_VISIT_ONLY');
  }
  if (quote.totalGrosze >= visit.priceGrosze - visit.discountGrosze)
    throw promoError('BETTER_DISCOUNT');
  if (input.expectedTotalGrosze !== undefined && input.expectedTotalGrosze !== quote.totalGrosze)
    throw promoError('PRICE_CHANGED');
  return {
    quote,
    link: {
      promoCodeId: null,
      referralCodeId: referral.id,
      referralRewardGrosze: terms.rewardGrosze,
    },
  };
}

export async function quotePromo(db: Tx, visit: Visit, code: string) {
  return (await resolvePromo(db, visit, { code }, false)).quote;
}

export async function promoFields(tx: Tx, visit: Visit, input: PromoRequest) {
  const { link, quote } = await resolvePromo(tx, visit, input, true);
  return {
    ...link,
    promoCodeText: quote.code,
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
  if (!visit.promoCodeText) return;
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
