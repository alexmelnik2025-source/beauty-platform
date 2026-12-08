import type { Calendar } from './api';
import type { Dictionary } from './i18n';

type Appointment = Pick<
  Calendar['appointments'][number],
  'awaitingApproval' | 'status' | 'paidAt' | 'start' | 'end' | 'wishes' | 'reservedProducts'
>;

export function calendarVisit(visit: Appointment, t: Dictionary, now = Date.now()) {
  const waiting = visit.awaitingApproval || visit.status === 'held';
  const current =
    !visit.paidAt &&
    !waiting &&
    visit.status === 'confirmed' &&
    Date.parse(visit.start) <= now &&
    now < Date.parse(visit.end);
  const backgroundColor = visit.paidAt
    ? '#ecebe7'
    : waiting
      ? '#fff0df'
      : current
        ? '#191919'
        : '#fff';
  const borderLeftColor = visit.paidAt ? '#bcbab2' : waiting ? '#d78339' : '#191919';
  const drink =
    visit.wishes?.drinkName || (visit.wishes?.drink && t.visit.drink[visit.wishes.drink]);
  const products = visit.reservedProducts?.map((product) => product.name).join(', ');
  const hint = waiting
    ? t.day.newVisitHint
    : products
      ? t.day.reserveHint + ': ' + products
      : drink;
  return { current, hint, style: { backgroundColor, borderLeftColor, borderLeftWidth: 3 } };
}
