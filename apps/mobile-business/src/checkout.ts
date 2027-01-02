import type { AppointmentDetail, BusinessApi, Checkout, Locale } from './api';
import { currencySign, moneyLocale } from './money';
import { amountDigits } from './day';
import type { PaymentMethod } from './payment';
import { billTax, type SalesTax, type TaxPercents } from './salesTax';
import { parseTip } from './tip';

export function isGrosze(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** The shares a salon in the USA offers at checkout (owner's "yes" of 01.01.2027). */
export const US_TIPS = [15, 18, 20] as const;

/** A share of the bill as a tip, to the cent. A bill below zero gives none. */
export function tipShare(bill: number, percent: number): number {
  return Math.round((Math.max(0, bill) * percent) / 100);
}

export function checkoutAmounts(
  service: number,
  products: number,
  discount: string,
  prepaid: number,
  tip: number | string,
  /** Vouchers used before pay for the products of the visit too. */
  vouchers = 0,
  /** In the USA a percentage is taken of the products too: the price after discounts, before tax. */
  tipOnProducts = false,
  /** Sales tax in the USA, on top of what is paid with money or a voucher; bonuses are not taxed. */
  rates?: TaxPercents,
) {
  if (![service, products, prepaid, vouchers].every(isGrosze)) {
    return {
      net: 0,
      due: 0,
      discount: null,
      tip: null,
      total: 0,
      validDiscount: false,
    };
  }
  const rebate = parseTip(discount);
  const net = service - (rebate ?? 0);
  const tax = billTax(rates, net - prepaid, products);
  const left = net - prepaid + products + tax.serviceTax + tax.productTax - vouchers;
  // USA: a bill can become smaller than what a voucher has paid (a lower tax, a discount). The
  // payment gives the rest back to the voucher.
  const due = rates ? Math.max(0, left) : left;
  const gratuity =
    typeof tip === 'number' ? tipShare(net + (tipOnProducts ? products : 0), tip) : parseTip(tip);
  return {
    net,
    due,
    ...(rates && { tax, returned: due - left }),
    discount: rebate,
    tip: gratuity,
    total: due + (gratuity ?? 0),
    validDiscount: rebate !== null && net >= prepaid && due >= 0 && isGrosze(due + (gratuity ?? 0)),
  };
}

/** "160,00 zł", or "160 zł" in a short label; cents are never dropped when there are any. */
export function visitMoney(grosze: number, currency: string, locale: Locale, short = false) {
  const digits = short
    ? amountDigits(grosze)
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const amount = new Intl.NumberFormat(moneyLocale(currency, locale), digits).format(grosze / 100);
  return withSign(amount, currency, locale);
}

/** "$13.32" as people in the USA write it; the sign stays behind the number everywhere else. */
function withSign(amount: string, currency: string, locale: Locale) {
  const sign = currencySign(currency);
  if (sign === '$' && moneyLocale(currency, locale).endsWith('-US')) {
    return amount.startsWith('-') ? '-$' + amount.slice(1) : '$' + amount;
  }
  return amount + '\u00a0' + sign;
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
  const rest = visitMoney(second, currency, locale, true);
  if (rest.startsWith('$')) return '$' + amount.format(first / 100) + ' + ' + rest;
  return amount.format(first / 100) + ' + ' + rest;
}

type Sums = Pick<
  AppointmentDetail,
  | 'priceGrosze'
  | 'discountGrosze'
  | 'paidBonusGrosze'
  | 'voucherGrosze'
  | 'productsGrosze'
  | 'salesTax'
>;

/** The tax of a visit: before the payment by today's bill, after it what was really taken. */
export function visitTax(
  visit: Sums & Partial<Pick<AppointmentDetail, 'paidAt'>>,
): SalesTax | undefined {
  const { salesTax } = visit;
  if (!salesTax || visit.paidAt) return salesTax;
  const services =
    (visit.priceGrosze ?? 0) - (visit.discountGrosze ?? 0) - (visit.paidBonusGrosze ?? 0);
  const { serviceTax, productTax } = billTax(salesTax, services, visit.productsGrosze ?? 0);
  return { ...salesTax, serviceTaxGrosze: serviceTax, productTaxGrosze: productTax };
}

/** What is still to pay before the additions made at checkout, from the server's sums. */
export function readVisitDue(visit: Sums) {
  // Null denotes hidden prices. Optional tenders and products default to zero.
  if (
    !visit ||
    (visit.priceGrosze !== null && !isGrosze(visit.priceGrosze)) ||
    ![
      visit.discountGrosze ?? 0,
      visit.paidBonusGrosze ?? 0,
      visit.voucherGrosze ?? 0,
      visit.productsGrosze ?? 0,
    ].every(isGrosze)
  )
    return null;
  const tax = visitTax(visit);
  const due =
    (visit.priceGrosze ?? 0) -
    (visit.discountGrosze ?? 0) -
    (visit.paidBonusGrosze ?? 0) -
    (visit.voucherGrosze ?? 0) +
    (visit.productsGrosze ?? 0) +
    (tax ? tax.serviceTaxGrosze + tax.productTaxGrosze : 0);
  // An old discount can be larger than the price: then nothing is left to pay.
  return Number.isSafeInteger(due) ? Math.max(0, due) : null;
}

export function visitDue(visit: Sums) {
  const due = readVisitDue(visit);
  if (due === null) throw new VisitAmountChanged();
  return due;
}

export type Settlement = {
  /** `visitDue` of what the person saw when pressing the button. */
  dueGrosze: number;
} & (
  | { checkout: Checkout }
  /** Transfer, other and bonuses: the server's checkout does not take them, "paid" does. */
  | {
      method: PaymentMethod | null;
      tipGrosze: number;
      bonusGrosze?: number;
      /** USA: the sum with sales tax and without the tip; the server refuses another one. */
      taxedDueGrosze?: number;
    }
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
  if (
    !visit?.id ||
    visit.paidAt ||
    !Number.isSafeInteger(visit.version) ||
    readVisitDue(visit) === null ||
    !isGrosze(settlement.dueGrosze) ||
    (visit.status !== 'confirmed' && visit.status !== 'completed')
  )
    throw new VisitAmountChanged();
  const { id } = visit;
  function checkStep(saved: AppointmentDetail, mutated: boolean) {
    if (
      saved?.id !== id ||
      saved.status !== 'completed' ||
      !Number.isSafeInteger(saved.version) ||
      !isGrosze(saved.tipGrosze)
    )
      throw new VisitAmountChanged();
    const changed = visitDue(saved) !== settlement.dueGrosze || !!saved.paidAt;
    if (mutated || changed) onStep(saved);
    if (changed) throw new VisitAmountChanged();
  }
  let current = visit;
  if (current.status === 'confirmed') {
    current = await api.setStatus(orgId, locationId, id, current.version, 'completed');
    checkStep(current, true);
  } else if (!('checkout' in settlement)) {
    // Checkout compares the total on the server; the plain "paid" mark does not.
    checkStep(await api.appointment(orgId, locationId, id), false);
  }
  if ('checkout' in settlement)
    return api.checkout(orgId, locationId, id, current.version, settlement.checkout);
  if (current.tipGrosze !== settlement.tipGrosze) {
    current = await api.setTip(orgId, locationId, id, current.version, settlement.tipGrosze);
    checkStep(current, true);
  }
  const pay = [orgId, locationId, id, current.version, true] as const;
  const how = settlement.method ?? undefined;
  const { bonusGrosze, taxedDueGrosze } = settlement;
  return taxedDueGrosze === undefined
    ? api.setPaid(...pay, how, bonusGrosze)
    : api.setPaid(...pay, how, bonusGrosze, undefined, taxedDueGrosze);
}
