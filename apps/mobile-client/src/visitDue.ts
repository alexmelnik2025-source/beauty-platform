import type { ClientAppointment } from './api';

type Priced = Pick<
  ClientAppointment,
  'service' | 'discountGrosze' | 'reservedBonusGrosze' | 'paidBonusGrosze'
>;

/** What the client pays at the salon: the service and the products put aside, less the rest. */
export function visitDue(visit: Priced, productsGrosze = 0): number {
  return Math.max(
    0,
    visit.service.priceGrosze +
      productsGrosze -
      (visit.discountGrosze ?? 0) -
      (visit.reservedBonusGrosze ?? 0) -
      (visit.paidBonusGrosze ?? 0),
  );
}
