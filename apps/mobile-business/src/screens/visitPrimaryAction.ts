import { colors } from '../colors';
import { moneyLocale } from '../money';
import type { AppointmentDetail, Locale } from '../api';

type Visit = Pick<AppointmentDetail, 'status' | 'paidAt' | 'start' | 'priceGrosze'>;

/**
 * The one black button of the card. Before the start there is nothing to take money for; from the
 * start it is "Check out" at once. Without the price (hidden until the visit took place) the
 * specialist first marks that the client came.
 */
export function visitPrimaryAction(visit: Visit, canChange: boolean, now = Date.now()) {
  if (!canChange) return null;
  if (visit.status === 'confirmed') {
    if (Date.parse(visit.start) > now) return 'upcoming';
    return visit.priceGrosze === null ? 'arrival' : 'payment';
  }
  // Completed visits always expose the price to editors. The calendar's permission can be stale.
  if (visit.status === 'completed' && !visit.paidAt && visit.priceGrosze !== null) return 'payment';
  return null;
}

export function saveVisitLabel(
  save: string,
  priceGrosze: number,
  currency: string,
  locale: Locale,
) {
  const price = new Intl.NumberFormat(moneyLocale(currency, locale), {
    style: 'currency',
    currency,
    minimumFractionDigits: priceGrosze % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(priceGrosze / 100);
  return `${save} · ${price}`;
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
    return { backgroundColor: colors.visitInk, color: colors.card, borderColor: colors.visitInk };
  if (visit.status === 'no_show' || visit.status === 'cancelled')
    return {
      backgroundColor: colors.visitCancelled,
      color: colors.cancelledText,
      borderColor: colors.cancelledBorder,
    };
  return { backgroundColor: colors.card, color: colors.visitInk, borderColor: colors.visitInk };
}
