import type { SalonReport, TillClose } from './api';
import { isTillAmount } from './tillCheck';

type TillPayment = {
  method: SalonReport['payments'][number]['method'] | 'bonusy';
  revenueGrosze: number;
};

/**
 * "Kasa dnia" uses the closing till for the salon and the visit report for a specialist.
 */
export interface Till {
  revenueGrosze: number;
  currency: string;
  own: boolean;
  methods: TillPayment[];
  unpaid: number;
  /** Task 229: the day's tips, apart from the money for the visits. */
  tipsGrosze: number;
}

function closingPayments(
  close: TillClose,
  payments: SalonReport['payments'],
): TillPayment[] | null {
  if (
    !isTillAmount(close.visitsCashGrosze) ||
    !isTillAmount(close.vouchersCashGrosze) ||
    (close.bonusesGrosze !== undefined && !isTillAmount(close.bonusesGrosze)) ||
    !Array.isArray(close.otherPayments)
  )
    return null;
  const rows: TillPayment[] = [];
  // Sales tax (USA) is in the drawer but is not the salon's money.
  const cash = close.visitsCashGrosze + close.vouchersCashGrosze - (close.salesTaxCashGrosze ?? 0);
  if (cash > 0 || payments.some((row) => row.method === 'cash')) {
    rows.push({ method: 'cash', revenueGrosze: cash });
  }
  for (const row of close.otherPayments) {
    if (
      !isTillAmount(row?.totalGrosze) ||
      !['card', 'blik', 'transfer', 'other'].includes(row.method)
    )
      return null;
    rows.push({
      method: row.method,
      revenueGrosze: row.totalGrosze - (row.salesTaxGrosze ?? 0),
    });
  }
  rows.sort((a, b) => b.revenueGrosze - a.revenueGrosze);
  const unknown = payments.find((row) => row.method === 'unknown');
  if (unknown) rows.push(unknown);
  return rows;
}

export function tillOf(
  report: SalonReport | null,
  date: string,
  close?: TillClose | null,
): Till | null {
  if (!report || report.from !== date || report.to !== date) return null;
  const { totals, location, payments, tips } = report;
  if (
    (report.scope !== 'own' && report.scope !== 'location') ||
    typeof location?.currency !== 'string' ||
    !/^[A-Za-z]{3}$/.test(location.currency) ||
    !isTillAmount(totals?.revenueGrosze) ||
    !isTillAmount(tips?.totalGrosze) ||
    !Number.isSafeInteger(totals.paid) ||
    !Number.isSafeInteger(totals.completed) ||
    totals.paid < 0 ||
    totals.completed < totals.paid ||
    !Array.isArray(payments) ||
    !payments.every(
      (row) =>
        isTillAmount(row?.revenueGrosze) &&
        ['cash', 'card', 'blik', 'transfer', 'other', 'unknown'].includes(row.method),
    )
  )
    return null;

  const closing =
    report.scope === 'location' && close?.date === date && close.currency === location.currency
      ? closingPayments(close, report.payments)
      : null;
  const methods: TillPayment[] = [...(closing ?? report.payments)];
  const bonus = report.bonusPayment;
  let amount = closing ? close?.bonusesGrosze : undefined;
  if (amount === undefined && bonus) {
    if (!isTillAmount(bonus.serviceGrosze) || !isTillAmount(bonus.productsGrosze)) return null;
    amount = bonus.serviceGrosze + bonus.productsGrosze;
    if (!isTillAmount(amount)) return null;
  }
  amount ??= 0;
  if (amount > 0) methods.push({ method: 'bonusy', revenueGrosze: amount });
  const unpaid = report.totals.completed - report.totals.paid;
  // Cash movements and counts need reconciliation even on a day without sales.
  const hasCashActivity = closing && (close?.movements?.length || close?.close);
  if (report.totals.paid === 0 && unpaid === 0 && !closing?.length && !hasCashActivity) return null;
  const revenueGrosze = closing
    ? methods.reduce((sum, row) => sum + row.revenueGrosze, 0)
    : totals.revenueGrosze;
  if (!isTillAmount(revenueGrosze)) return tillOf(report, date);
  return {
    revenueGrosze,
    currency: report.location.currency,
    own: report.scope === 'own',
    methods,
    unpaid,
    tipsGrosze: report.tips.totalGrosze,
  };
}
