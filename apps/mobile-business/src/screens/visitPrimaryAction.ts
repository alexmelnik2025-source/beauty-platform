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
  if (visit.paidAt) return { backgroundColor: '#ecebe7', color: '#47463f', borderColor: '#bcbab2' };
  if (visit.awaitingApproval || visit.status === 'held')
    return { backgroundColor: '#fff0df', color: '#743c0c', borderColor: '#d78339' };
  if (inProgress) return { backgroundColor: '#191919', color: '#fff', borderColor: '#191919' };
  if (visit.status === 'no_show' || visit.status === 'cancelled')
    return { backgroundColor: '#f6dcd9', color: '#762e28', borderColor: '#d9aaa5' };
  return { backgroundColor: '#fff', color: '#191919', borderColor: '#191919' };
}
