import { ApiError, type FiscalReport, type Locale, type Shift } from './api';
import { fill, type Dictionary } from './i18n';
import { pluralForm } from './plural';
import { parseTillAmount } from './tillCheck';

export function quantity(n: number, locale: Locale, t: Dictionary, mark = false) {
  const w = t.accounting;
  const plural = pluralForm(locale, n);
  const [one, few, many] = mark ? [w.markOne, w.markFew, w.markMany] : [w.one, w.few, w.many];
  const label = plural === 'one' ? one : plural === 'few' ? few : many;
  return fill(label, { n: String(n) });
}
export function shiftLabel(row: Shift, locale: Locale, t: Dictionary) {
  if (row.settled) return t.accounting.finished;
  return t.accounting.finish + (row.missing ? ' · ' + quantity(row.missing, locale, t, true) : '');
}

export function fiscalReport(
  total: string,
  split: boolean,
  services: string,
  products: string,
): FiscalReport | null {
  const totalGrosze = parseTillAmount(total);
  if (totalGrosze === null) return null;
  if (!split) return { totalGrosze };
  const servicesGrosze = parseTillAmount(services);
  const productsGrosze = parseTillAmount(products);
  if (
    servicesGrosze === null ||
    productsGrosze === null ||
    servicesGrosze + productsGrosze !== totalGrosze
  )
    return null;
  return { totalGrosze, servicesGrosze, productsGrosze };
}

// Only a rejected write can be corrected locally. A failed read cannot confirm a payment.
export function settlementFailure(error: unknown, reading: boolean) {
  if (reading || !(error instanceof ApiError)) return 'refresh';
  if (
    error.status === 409 &&
    ['VOUCHER_BALANCE', 'VOUCHER_BALANCE_CHANGED', 'VOUCHER_EXPIRED', 'VOUCHER_CANCELLED'].includes(
      error.code ?? '',
    )
  )
    return 'voucher';
  // The first tap went through with other details: only a fresh read tells with which.
  if (error.code === 'IDEMPOTENCY_KEY_REUSED') return 'refresh';
  if (error.status === 400 || error.status === 422) {
    return error.details.some(
      ({ path }) => path === 'voucherCode' || path === 'checkout.voucherCode',
    )
      ? 'voucher'
      : 'input';
  }
  return 'refresh';
}
