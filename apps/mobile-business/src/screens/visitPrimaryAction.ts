import { colors } from '../colors';
import type { AppointmentDetail, Locale } from '../api';

type Visit = Pick<AppointmentDetail, 'status' | 'paidAt'>;

export function visitPrimaryAction(visit: Visit, canChange: boolean) {
  if (!canChange) return null;
  if (visit.status === 'confirmed') return 'arrival';
  if (visit.status === 'completed' && !visit.paidAt) return 'payment';
  return null;
}

export function saveVisitLabel(
  save: string,
  priceGrosze: number,
  currency: string,
  locale: Locale,
) {
  const price = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: priceGrosze % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(priceGrosze / 100);
  return `${save} · ${price}`;
}

export function visitBadge(
  visit: Pick<AppointmentDetail, 'status' | 'paidAt' | 'awaitingApproval'>,
  inProgress: boolean,
) {
  if (visit.paidAt)
    return {
      backgroundColor: colors.visitPaid,
      color: colors.paidText,
      borderColor: colors.paidBorder,
    };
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
