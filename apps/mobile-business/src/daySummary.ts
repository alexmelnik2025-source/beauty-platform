import type { DayMoneyData } from './rateStepsApi';
import type { Locale, DaySummary } from './api';

import { fill, type Dictionary } from './i18n';
import { percentOf } from './screens/dayNetWords';

export function productCommissionLabel(
  percent: number,
  locale: Locale,
  t: Dictionary,
  base?: Person['productCommissionBase'],
) {
  return percent > 0
    ? fill(t.day.productCommission, { percent: percentOf(percent, base, locale) ?? '' }).trim()
    : null;
}

type Person = DaySummary['staff'][number] & { payments?: DaySummary['payments'] };

/** What came in with shop orders, paid another way: received by the salon, at nobody's visit. */
export function orderReceipts(report: DaySummary) {
  const visits = report.staff.reduce((sum, person) => sum + person.totalGrosze, 0);
  const other = report.payments.find((p) => p.method === 'other')?.amountGrosze ?? 0;
  return Math.max(0, Math.min(other, report.totalGrosze - visits));
}

// The endpoint groups tenders across the report. With one specialist, every tender
// belongs to them. With one receipt method, each specialist's receipts use that method.
export function staffPayments(report: DaySummary, person: Person): DaySummary['payments'] {
  if (person.payments) return person.payments;
  // Shop orders belong to nobody.
  const orders = orderReceipts(report);
  const payments = report.payments
    .map((p) => (p.method === 'other' ? { ...p, amountGrosze: p.amountGrosze - orders } : p))
    .filter((p) => p.amountGrosze > 0);
  if (report.staff.length === 1) return payments;
  const receipts = payments.filter((p) => p.method !== 'bonus' && p.method !== 'voucher');
  if (receipts.length !== 1 || person.totalGrosze === 0) return [];
  return [{ method: receipts[0]!.method, amountGrosze: person.totalGrosze }];
}

export function salonShare(report: DaySummary) {
  return report.scope === 'location' ? report.ownerShareGrosze : null;
}

// Receipts belong to the visit. Sales and commissions belong to the credited seller.
// Only tips still due enter the payout, so include those on both sides of the balance.
export function dayMoney(people: DayMoneyData['staff'], unassigned = 0) {
  let services = 0,
    products = unassigned,
    visits = 0,
    quantity = 0;
  let monthTopUp = 0,
    servicePay = 0,
    productPay = 0,
    payout = 0,
    tips = 0;
  for (const person of people) {
    for (const item of person.services) {
      services += item.amountGrosze;
      visits += item.quantity;
    }
    products += person.productsGrosze;
    quantity += person.productsQuantity;
    monthTopUp += person.monthTopUpGrosze ?? 0;
    servicePay += person.commissionGrosze ?? 0;
    productPay += person.productCommissionGrosze ?? 0;
    payout += person.payoutGrosze ?? 0;
    tips += person.tipsGrosze;
  }
  const dueTips = payout - servicePay - productPay;
  const total = services + products + dueTips;
  return {
    services,
    products,
    visits,
    quantity,
    servicePay: servicePay - monthTopUp,
    monthTopUp,
    productPay,
    payout,
    dueTips,
    paidTips: tips - dueTips,
    total,
    share: total - payout,
  };
}
