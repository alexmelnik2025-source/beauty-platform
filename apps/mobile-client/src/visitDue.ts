import type { ClientAppointment } from './api';

type Priced = Pick<
  ClientAppointment,
  'service' | 'discountGrosze' | 'reservedBonusGrosze' | 'paidBonusGrosze'
>;

/** What the client pays at the salon: the service and the products put aside, less the rest. */
export function visitDue(visit: Priced, productsGrosze = 0): number {
  const price = visit.service?.priceGrosze;
  const { discountGrosze = 0, reservedBonusGrosze = 0, paidBonusGrosze = 0 } = visit;
  const amounts = [price, productsGrosze, discountGrosze, reservedBonusGrosze, paidBonusGrosze];

  // Both visit screens use formatPrice, which displays a dash for an invalid total.
  if (!amounts.every((amount) => Number.isSafeInteger(amount) && amount >= 0)) return NaN;

  const total = price + productsGrosze;
  if (!Number.isSafeInteger(total)) return NaN;

  return Math.max(0, total - discountGrosze - reservedBonusGrosze - paidBonusGrosze);
}
