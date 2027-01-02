import { serverNow } from './serverClock';
import { drinkCode, hasVisibleText } from './wishes';
import { gridUnpaidLabel } from './calendarGridWords';
import { colors } from './colors';
import type { Calendar } from './api';
import type { Dictionary } from './i18n';

type Appointment = Pick<
  Calendar['appointments'][number],
  'awaitingApproval' | 'status' | 'paidAt' | 'start' | 'end' | 'wishes' | 'reservedProducts'
>;

function visitMarker(visit: Appointment, t: Dictionary, canSeePayment: boolean) {
  if (visit.status === 'no_show') {
    return {
      symbol: '×',
      label: t.visit.status.no_show,
      style: {
        backgroundColor: colors.visitCancelled,
        borderColor: colors.cancelledText,
        borderStyle: 'dashed' as const,
        borderWidth: 2,
      },
    };
  }
  if (visit.status === 'completed' && visit.paidAt === null && canSeePayment) {
    return {
      symbol: '!',
      label: gridUnpaidLabel(t),
      style: {
        backgroundColor: colors.visitWaiting,
        borderColor: colors.waitingText,
        borderStyle: 'solid' as const,
        borderWidth: 2,
      },
    };
  }
}

export function calendarVisit(
  visit: Appointment,
  t: Dictionary,
  now = serverNow(),
  canSeePayment = true,
) {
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
  const marker = visitMarker(visit, t, canSeePayment);
  return {
    current,
    hint,
    marker,
    style: marker?.style ?? { backgroundColor, borderLeftColor, borderLeftWidth: 3 },
  };
}
