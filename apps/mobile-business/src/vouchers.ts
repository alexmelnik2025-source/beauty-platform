import {
  ApiError,
  type GiftVoucher,
  type GiftVoucherDetails,
  type GiftVoucherList,
  type VisitVoucherPayments,
} from './api';
import { addDays, dayTitle, formatPrice, type DayLocale } from './day';
import { errorText } from './errors';
import { fill, type Dictionary } from './i18n';
import { parseTip, tipInput } from './tip';
import { usCardWords } from './usGiftCards';

/** Task 492: the errors of "Bony podarunkowe" in the person's language; the rest as usual. */
export function voucherErrorText(error: unknown, t: Dictionary): string {
  if (error instanceof ApiError) {
    const v = t.vouchers;
    switch (error.code) {
      case 'VOUCHER_BALANCE':
        return v.errorBalance;
      case 'VOUCHER_EXPIRED':
        return v.errorExpired;
      case 'VOUCHER_CANCELLED':
        return v.errorCancelled;
      case 'VISIT_NOT_PAYABLE':
        return v.errorVisitNotPayable;
      case 'VISIT_COVERED':
        return v.visitCovered;
      case 'VOUCHER_BALANCE_CHANGED':
      case 'VOUCHER_CASH_OUT_LIMIT':
      case 'VOUCHER_CASHED_OUT':
        return t.checkout.voucherChanged;
      case 'VOUCHER_DATE_PAST':
        return v.errorDatePast;
      case 'NOT_FOUND':
      case 'VALIDATION_ERROR':
        return v.notFound;
    }
  }
  return errorText(error, t);
}

/** Selling starts at one currency unit. A payment can use the last grosz. */
export function voucherAmount(text: string, operation: 'sale' | 'payment'): number | null {
  const amount = parseTip(text);
  return amount !== null && amount >= (operation === 'sale' ? 100 : 1) ? amount : null;
}

/** "Ważny", "Wykorzystany"… */
export function voucherStatus(voucher: Pick<GiftVoucher, 'status'>, t: Dictionary): string {
  const v = t.vouchers;
  const label = {
    active: v.statusActive,
    used: v.statusUsed,
    expired: v.statusExpired,
    cancelled: v.statusCancelled,
  }[voucher.status];
  return typeof label === 'string' ? label : '—';
}

function voucherPrice(value: number, currency: string, locale: DayLocale): string {
  return Number.isSafeInteger(value) && value >= 0 ? formatPrice(value, currency, locale) : '—';
}

function voucherBalance(
  voucher: Pick<GiftVoucher, 'balanceGrosze' | 'amountGrosze'>,
  t: Dictionary,
  currency: string,
  locale: DayLocale,
): string {
  return fill(t.vouchers.left, {
    left: voucherPrice(voucher.balanceGrosze, currency, locale),
    amount: voucherPrice(voucher.amountGrosze, currency, locale),
  });
}

function isVoucherDay(value: unknown): value is string {
  return typeof value === 'string' && !!value && parseValidUntil(value) === value;
}

function voucherExpiry(
  { validUntil: value, neverExpires }: Pick<GiftVoucher, 'validUntil' | 'neverExpires'>,
  t: Dictionary,
  locale: DayLocale,
): string {
  if (neverExpires) return usCardWords[locale].noExpiration;
  if (value === null) return t.vouchers.noEnd;
  return isVoucherDay(value) ? fill(t.vouchers.validUntil, { date: dayTitle(value, locale) }) : '—';
}

/** "Zostało 80,00 zł z 200,00 zł · Ważny do piątek, 31 grudnia" (or "Bez terminu ważności"). */
export function voucherLine(
  voucher: Pick<GiftVoucher, 'balanceGrosze' | 'amountGrosze' | 'validUntil' | 'neverExpires'>,
  t: Dictionary,
  currency: string,
  locale: DayLocale,
): string {
  const left = voucherBalance(voucher, t, currency, locale);
  return `${left} · ${voucherExpiry(voucher, t, locale)}`;
}

/** Task 501: may be used now and ends by `until` (30 days from the salon's today, from the API). */
export function endsSoon(
  voucher: Pick<GiftVoucher, 'status' | 'validUntil'>,
  until: string,
): boolean {
  // The API sets the cutoff to 30 calendar days after today in the salon's time zone.
  return (
    voucher.status === 'active' &&
    isVoucherDay(voucher.validUntil) &&
    isVoucherDay(until) &&
    voucher.validUntil <= until &&
    voucher.validUntil >= addDays(until, -30)
  );
}

/** "2026-12-31" or empty: what was typed in "Ważny do" (RRRR-MM-DD); undefined = not a day. */
export function parseValidUntil(text: string): string | null | undefined {
  const typed = text.trim();
  if (typed === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(typed)) return undefined;
  const [y, m, d] = typed.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? typed
    : undefined;
}

export function voucherLookupCode(text: string): string | null {
  const compact = text.replace(/[\s‐‑-]/g, '');
  return /^[a-zA-Z0-9]{4,20}$/.test(compact) ? compact.toUpperCase() : null;
}

/** The whole code as the server makes it (8 characters); '' while typing, null = not a code. */
export function typedVoucher(text: string): string | null {
  const compact = text.replace(/[\s‐‑-]/g, '');
  if (compact.length < 8) return '';
  return compact.length === 8 ? voucherLookupCode(compact) : null;
}

/** Why nothing can be paid with a voucher that exists. */
export function voucherProblem(status: GiftVoucher['status'], t: Dictionary): string {
  const problem = {
    active: '',
    used: t.checkout.voucherEmpty,
    expired: t.vouchers.errorExpired,
    cancelled: t.vouchers.errorCancelled,
  }[status];
  return typeof problem === 'string' ? problem : t.error.generic;
}

const REFUSED = [
  'VOUCHER_BALANCE',
  'VOUCHER_BALANCE_CHANGED',
  'VOUCHER_EXPIRED',
  'VOUCHER_CANCELLED',
];

/** The server did not take the voucher for the visit; nothing was paid. '' for any other error. */
export function voucherRefusal(error: unknown, t: Dictionary): string {
  if (!(error instanceof ApiError) || error.status !== 409 || !REFUSED.includes(error.code ?? ''))
    return '';
  if (error.code === 'VOUCHER_BALANCE_CHANGED') return t.checkout.voucherChanged;
  return error.code === 'VOUCHER_BALANCE' ? t.checkout.invalidVoucher : voucherErrorText(error, t);
}

/** "ABCD-EFGH": easier to read and type; the dash does not matter when the code is checked. */
export function printedCode(code: string): string {
  if (typeof code !== 'string' || !code.trim()) return '—';
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/**
 * Task 497: "Wyślij bon" — the voucher as a message for the client (or whoever gives it):
 * the salon, the amount (what is left, once paid with), for whom, the code and the last day.
 * Task 539: `checkUrl` — while the salon page is public, the link where the client sees what is
 * left (`/b/<salon>?bon=<code>`).
 */
export function voucherText(
  voucher: Pick<
    GiftVoucher,
    'code' | 'amountGrosze' | 'balanceGrosze' | 'recipient' | 'validUntil' | 'neverExpires'
  >,
  salonName: string,
  t: Dictionary,
  currency: string,
  locale: DayLocale,
  checkUrl?: string,
): string {
  const v = t.vouchers;
  return [
    fill(v.shareTitle, { salon: salonName }),
    // Part already paid with: what is left of how much.
    voucher.balanceGrosze === voucher.amountGrosze && Number.isSafeInteger(voucher.amountGrosze)
      ? fill(v.shareAmount, { amount: voucherPrice(voucher.amountGrosze, currency, locale) })
      : voucherBalance(voucher, t, currency, locale),
    ...(voucher.recipient ? [fill(v.forWhom, { name: voucher.recipient })] : []),
    fill(v.shareCode, { code: printedCode(voucher.code) }),
    voucherExpiry(voucher, t, locale),
    ...(checkUrl ? [fill(v.shareCheck, { url: checkUrl })] : []),
  ].join('\n');
}

/** Task 539: the salon page with the voucher code filled in — the client sees what is left. */
export function voucherCheckLink(bookingPage: string, code: string): string {
  if (typeof code !== 'string' || !code.trim()) return '';
  return `${bookingPage}?bon=${encodeURIComponent(code)}`;
}

export interface VoucherPaymentAttempt {
  voucherId: string;
  amountGrosze: number;
  priorUseIds: ReadonlySet<string>;
}

function isNewId(id: string, prior: ReadonlySet<string>): boolean {
  return typeof id === 'string' && id.trim().length > 0 && !prior.has(id);
}

const isAttempt = (
  payment: VisitVoucherPayments['payments'][number],
  attempt: VoucherPaymentAttempt,
) =>
  payment.voucherId === attempt.voucherId &&
  payment.amountGrosze === attempt.amountGrosze &&
  isNewId(payment.id, attempt.priorUseIds);

/** After a lost redemption response, check the visit ledger before accepting another payment. */
export function hasNewVoucherPayment(
  payments: VisitVoucherPayments,
  attempt: VoucherPaymentAttempt,
): boolean {
  return payments.payments.some((p) => !p.undoneDate && isAttempt(p, attempt));
}

/** The server took it, even if a manager has undone it since: the next one is a new payment. */
export function isVoucherPaymentListed(
  payments: VisitVoucherPayments,
  attempt: VoucherPaymentAttempt,
): boolean {
  return payments.payments.some((p) => isAttempt(p, attempt));
}

function voucherRemainder(toPayGrosze: number | null, paidGrosze: number): number | null {
  if (
    toPayGrosze === null ||
    !Number.isSafeInteger(toPayGrosze) ||
    !Number.isSafeInteger(paidGrosze) ||
    paidGrosze < 0
  )
    return null;
  return Math.max(0, toPayGrosze - paidGrosze);
}

/**
 * Task 545: what the client still pays for the visit after the gift vouchers (0 = the vouchers
 * covered it); null when there is nothing to say — no voucher payment or no visit price.
 */
export function visitVoucherLeft(toPayGrosze: number | null, paidGrosze: number): number | null {
  return paidGrosze === 0 ? null : voucherRemainder(toPayGrosze, paidGrosze);
}

/**
 * Task 542: what the amount field of "Zapłać bonem" in the visit card starts with — what is left to
 * pay for the visit ("90" or "49,50"); empty when the price is hidden or all is paid.
 */
export function visitVoucherAmount(toPayGrosze: number | null, paidGrosze: number): string {
  const left = voucherRemainder(toPayGrosze, paidGrosze);
  return left === null ? '' : tipInput(left);
}

/** A missing receipt (including malformed 2xx JSON) does not rule out a committed write. */
export function uncertainVoucherWrite(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    // The server knows the key: the first request is still running, or it was applied and only its
    // answer is lost. Neither is a refusal.
    error.code === 'REQUEST_IN_PROGRESS' ||
    error.code === 'CONFLICT' ||
    error.status < 400 ||
    error.status === 408 ||
    error.status >= 500
  );
}

export interface CounterPayment {
  amountGrosze: number;
  priorIds: string[];
}

export function hasCounterPayment(uses: GiftVoucherDetails['uses'], attempt: CounterPayment) {
  const prior = new Set(attempt.priorIds);
  return uses.some(
    (use) =>
      isNewId(use.id, prior) &&
      !use.undoneDate &&
      !use.appointmentId &&
      !use.cashOut &&
      use.amountGrosze === attempt.amountGrosze,
  );
}

/**
 * One unfinished sale or payment and its Idempotency-Key. The key belongs to that operation only:
 * once the salon's records show it, the next identical one is a new operation with a new key.
 */
export interface VoucherAttempt {
  request: string;
  key: string;
  amountGrosze: number;
  /** Payment: the payments of the voucher before it. */
  priorIds?: string[];
  /**
   * Sale: the newest voucher of the same amount before it, null = there was none. Missing = the
   * list was not loaded, so only the person can tell.
   */
  priorSale?: string | null;
}

/** The newest voucher of the amount; the list starts with the newest and an amount never changes. */
export function newestSale(list: GiftVoucherList | null, amountGrosze: number) {
  if (!Array.isArray(list?.vouchers)) return undefined;
  for (const voucher of list.vouchers) {
    // An incomplete snapshot cannot establish that no matching sale existed.
    if (!Number.isSafeInteger(voucher?.amountGrosze) || voucher.amountGrosze <= 0) return undefined;
    if (voucher.amountGrosze === amountGrosze) {
      return typeof voucher.id === 'string' && voucher.id.trim() ? voucher.id : undefined;
    }
  }
  return null;
}

/** The list shows a voucher the unfinished sale may have made. */
export function saleListed(list: GiftVoucherList, attempt: VoucherAttempt): boolean {
  if (attempt.priorSale === undefined) return false;
  const latest = newestSale(list, attempt.amountGrosze);
  return typeof latest === 'string' && latest.trim().length > 0 && latest !== attempt.priorSale;
}

/** The history shows the unfinished payment, even one a manager has undone since. */
export function paymentListed(uses: GiftVoucherDetails['uses'], attempt: VoucherAttempt): boolean {
  const prior = new Set(attempt.priorIds);
  return uses.some(
    (use) =>
      isNewId(use.id, prior) &&
      !use.appointmentId &&
      !use.cashOut &&
      use.amountGrosze === attempt.amountGrosze,
  );
}

export function markCancelled(
  list: GiftVoucherList | null,
  cancelled: GiftVoucher,
): GiftVoucherList | null {
  const old = list?.vouchers.find((x) => x.id === cancelled.id);
  if (!list || !old || old.status !== 'active') return list;
  const soon = list.expiringSoon;
  return {
    ...list,
    vouchers: list.vouchers.map((x) => (x.id === cancelled.id ? cancelled : x)),
    activeBalanceGrosze: Math.max(0, list.activeBalanceGrosze - old.balanceGrosze),
    expiringSoon: endsSoon(old, soon.until)
      ? {
          ...soon,
          count: Math.max(0, soon.count - 1),
          balanceGrosze: Math.max(0, soon.balanceGrosze - old.balanceGrosze),
        }
      : soon,
  };
}
