import { serverNow } from './serverClock';
import { drinkCode, hasVisibleText } from './wishes';
import { colors } from './colors';
import type { Calendar } from './api';
import type { Dictionary } from './i18n';

type Appointment = Pick<
  Calendar['appointments'][number],
  'awaitingApproval' | 'status' | 'paidAt' | 'start' | 'end' | 'wishes' | 'reservedProducts'
>;

export function calendarVisit(visit: Appointment, t: Dictionary, now = serverNow()) {
  const waiting = visit.awaitingApproval || visit.status === 'held';
  const current =
    !visit.paidAt &&
    !waiting &&
    visit.status === 'confirmed' &&
    Date.parse(visit.start) <= now &&
    now < Date.parse(visit.end);
  const backgroundColor = visit.paidAt
    ? colors.visitPaid
    : waiting
      ? colors.visitWaiting
      : current
        ? colors.visitInk
        : colors.visitCard;
  const borderLeftColor = visit.paidAt
    ? colors.paidBorder
    : waiting
      ? colors.waitingBorder
      : colors.visitInk;
  const drinkName = visit.wishes?.drinkName;
  const drink = drinkCode(visit.wishes?.drink);
  const products = Array.isArray(visit.reservedProducts)
    ? visit.reservedProducts
        .map((product) => product?.name)
        .filter(hasVisibleText)
        .join(', ')
    : '';
  const hint = waiting
    ? t.day.newVisitHint
    : products
      ? t.day.reserveHint + ': ' + products
      : hasVisibleText(drinkName)
        ? drinkName
        : drink
          ? t.visit.drink[drink]
          : undefined;
  return { current, hint, style: { backgroundColor, borderLeftColor, borderLeftWidth: 3 } };
}
