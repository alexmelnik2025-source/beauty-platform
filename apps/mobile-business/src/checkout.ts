import type { AppointmentDetail, BusinessApi, Checkout, Locale } from './api';
import { currencySign, moneyLocale } from './money';
import { amountDigits } from './day';
import type { PaymentMethod } from './payment';
import { parseTip } from './tip';

export function checkoutAmounts(
  service: number,
  products: number,
  discount: string,
  prepaid: number,
  tip: 0 | 5 | 10 | string,
) {
  const rebate = parseTip(discount);
  const net = service - (rebate ?? 0);
  const due = net - prepaid + products;
  const gratuity =
    typeof tip === 'number' ? Math.round((Math.max(0, net) * tip) / 100) : parseTip(tip);
  return {
    net,
    due,
    discount: rebate,
    tip: gratuity,
    total: due + (gratuity ?? 0),
    validDiscount: rebate !== null && net >= prepaid,
  };
}

/** "160,00 zł", or "160 zł" in a short label; cents are never dropped when there are any. */
export function visitMoney(grosze: number, currency: string, locale: Locale, short = false) {
  const digits = short
    ? amountDigits(grosze)
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const amount = new Intl.NumberFormat(moneyLocale(currency, locale), digits).format(grosze / 100);
  return amount + '\u00a0' + currencySign(currency);
}

/**
 * What a voucher with this balance pays and what is left, the same as the server's rule: all of it
 * with the tip, or else the bill as far as it goes and the whole tip in another way.
 */
export function splitVoucher(balance: number, due: number, total: number) {
  const voucher = balance >= total ? total : Math.min(balance, due);
  return { voucher, rest: total - voucher };
}

/** "80 + 40 zł" */
export function splitMoney(first: number, second: number, currency: string, locale: Locale) {
  const amount = new Intl.NumberFormat(moneyLocale(currency, locale), amountDigits(first));
  return amount.format(first / 100) + ' + ' + visitMoney(second, currency, locale, true);
}

type Sums = Pick<
  AppointmentDetail,
  'priceGrosze' | 'discountGrosze' | 'paidBonusGrosze' | 'voucherGrosze' | 'productsGrosze'
>;

/** What is still to pay before the additions made at checkout, from the server's sums. */
export function visitDue(visit: Sums) {
  return (
    (visit.priceGrosze ?? 0) -
    (visit.discountGrosze ?? 0) -
    (visit.paidBonusGrosze ?? 0) -
    (visit.voucherGrosze ?? 0) +
    (visit.productsGrosze ?? 0)
  );
}

export type Settlement = {
  /** `visitDue` of what the person saw when pressing the button. */
  dueGrosze: number;
} & (
  | { checkout: Checkout }
  /** Transfer, other and bonuses: the server's checkout does not take them, "paid" does. */
  | { method: PaymentMethod | null; tipGrosze: number; bonusGrosze?: number }
);

/** Nothing was paid: the sum on the server is not the one on the screen. */
export class VisitAmountChanged extends Error {}

/**
 * One press of "Check out". A visit still "confirmed" is first marked as "came" — the server
 * takes payment only then. Every request carries the version read before it, so a repeated
 * press never pays twice; `onStep` keeps the saved steps when a later one fails.
 */
export async function settleVisit(
  api: Pick<BusinessApi, 'appointment' | 'setStatus' | 'setTip' | 'setPaid' | 'checkout'>,
  orgId: string,
  locationId: string,
  visit: AppointmentDetail,
  settlement: Settlement,
  onStep: (visit: AppointmentDetail) => void,
): Promise<AppointmentDetail> {
  const { id } = visit;
  let current = visit;
  let server: AppointmentDetail | null = null;
  if (current.status === 'confirmed') {
    current = await api.setStatus(orgId, locationId, id, current.version, 'completed');
    onStep(current);
    server = current;
  } else if (!('checkout' in settlement)) {
    // Checkout compares the total on the server; the plain "paid" mark does not.
    server = await api.appointment(orgId, locationId, id);
  }
  if (server && visitDue(server) !== settlement.dueGrosze) {
    if (server !== current) onStep(server);
    throw new VisitAmountChanged();
  }
  if ('checkout' in settlement)
    return api.checkout(orgId, locationId, id, current.version, settlement.checkout);
  if (current.tipGrosze !== settlement.tipGrosze) {
    current = await api.setTip(orgId, locationId, id, current.version, settlement.tipGrosze);
    onStep(current);
  }
  return api.setPaid(
    orgId,
    locationId,
    id,
    current.version,
    true,
    settlement.method ?? undefined,
    settlement.bonusGrosze,
  );
}
