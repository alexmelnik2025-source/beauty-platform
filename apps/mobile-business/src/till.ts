import type { SalonReport, TillClose } from './api';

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

function closingPayments(close: TillClose, payments: SalonReport['payments']): TillPayment[] {
  const rows: TillPayment[] = [];
  const cash = close.visitsCashGrosze + close.vouchersCashGrosze;
  if (cash > 0 || payments.some((row) => row.method === 'cash')) {
    rows.push({ method: 'cash', revenueGrosze: cash });
  }
  for (const row of close.otherPayments) {
    rows.push({ method: row.method, revenueGrosze: row.totalGrosze });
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
  const closing =
    report.scope === 'location' && close?.date === date
      ? closingPayments(close, report.payments)
      : null;
  const methods: TillPayment[] = [...(closing ?? report.payments)];
  const bonus = report.bonusPayment;
  const amount =
    closing && close?.bonusesGrosze !== undefined
      ? close.bonusesGrosze
      : bonus
        ? bonus.serviceGrosze + bonus.productsGrosze
        : 0;
  if (amount > 0) methods.push({ method: 'bonusy', revenueGrosze: amount });
  const unpaid = report.totals.completed - report.totals.paid;
  if (report.totals.paid === 0 && unpaid === 0 && !closing?.length) return null;
  return {
    revenueGrosze: closing
      ? methods.reduce((sum, row) => sum + row.revenueGrosze, 0)
      : report.totals.revenueGrosze,
    currency: report.location.currency,
    own: report.scope === 'own',
    methods,
    unpaid,
    tipsGrosze: report.tips.totalGrosze,
  };
}
