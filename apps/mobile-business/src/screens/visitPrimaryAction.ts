import { serverNow } from '../serverClock';
import { colors } from '../colors';
import { shortPrice } from '../newVisit';
import type { AppointmentDetail, Locale } from '../api';

type Visit = Pick<AppointmentDetail, 'status' | 'paidAt' | 'start' | 'priceGrosze'>;

/**
 * The one black button of the card. Before the start there is nothing to take money for; from the
 * start it is "Check out" at once. Without the price (hidden until the visit took place) the
 * specialist first marks that the client came.
 */
export function visitPrimaryAction(visit: Visit, canChange: boolean, now = serverNow()) {
  if (!canChange || visit.paidAt !== null) return null;
  if (visit.status === 'confirmed') {
    const start = Date.parse(visit.start);
    if (!Number.isFinite(start) || !Number.isFinite(now)) return null;
    if (start > now) return 'upcoming';
    if (visit.priceGrosze === null) return 'arrival';
  } else if (visit.status !== 'completed') return null;
  // Completed visits always expose the price to editors. The calendar's permission can be stale.
  const price = visit.priceGrosze;
  return price !== null && Number.isSafeInteger(price) && price >= 0 ? 'payment' : null;
}

export function saveVisitLabel(
  save: string,
  priceGrosze: number,
  currency: string,
  locale: Locale,
) {
  const price = shortPrice(priceGrosze, currency, locale);
  return price ? `${save} · ${price}` : save;
}

export function visitBadge(
  visit: Pick<AppointmentDetail, 'status' | 'awaitingApproval'>,
  inProgress: boolean,
) {
  if (visit.awaitingApproval || visit.status === 'held')
    return {
      backgroundColor: colors.visitWaiting,
      color: colors.waitingText,
      borderColor: colors.waitingBorder,
    };
  if (inProgress)
    return {
      backgroundColor: colors.visitInk,
      color: colors.onVisitInk,
      borderColor: colors.visitInk,
    };
  if (visit.status === 'no_show' || visit.status === 'cancelled')
    return {
      backgroundColor: colors.visitCancelled,
      color: colors.cancelledText,
      borderColor: colors.cancelledBorder,
    };
  return { backgroundColor: colors.card, color: colors.visitInk, borderColor: colors.visitInk };
}
