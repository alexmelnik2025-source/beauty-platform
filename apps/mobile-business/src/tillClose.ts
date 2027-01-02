import type { paths } from '@beauty/api-client';
import type { BusinessApi, TillClose } from './api';
import { fill, type Dictionary } from './i18n';

/**
 * Task 232: "Zamknij kasę" — the cash counted in the till at the end of the day, beside what
 * the visits of that day paid in cash brought. No React Native imports, so it is tested with
 * Vitest (test/tillClose.test.ts).
 */
export type TillDifference =
  { kind: 'matches' } | { kind: 'missing'; grosze: number } | { kind: 'surplus'; grosze: number };

/** What the counted cash says: it matches, something is missing, or there is too much. */
export function tillDifference(close: NonNullable<TillClose['close']>): TillDifference {
  const diff = close.differenceGrosze;
  if (diff === 0) return { kind: 'matches' };
  return diff < 0 ? { kind: 'missing', grosze: -diff } : { kind: 'surplus', grosze: diff };
}

/** Cash payments changed after the till was counted (a visit paid or unpaid later). */
export function changedSinceClose(view: TillClose): boolean {
  return view.close !== null && view.close.expectedCashGrosze !== view.expectedCashGrosze;
}

/** 15000 → "150", 15050 → "150,50" — the counted amount back in the field. */
export function cashInput(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const cents = hundredths % 100;
  return cents === 0 ? String(whole) : `${whole},${String(cents).padStart(2, '0')}`;
}

/** "150", "150,5", "150.50" → hundredths; null when empty or not an amount. */
export function parseCash(text: string): number | null {
  // Spaces in a pasted amount may group thousands. Never join separate lines or fractions.
  const match = /^(\d{1,7}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,2})(?:[,.](\d{1,2}))?$/.exec(
    text.trim(),
  );
  if (!match) return null;
  const whole = match[1]!.replace(/\s/g, '');
  const grosze = Number(whole + (match[2] ?? '').padEnd(2, '0'));
  return whole.length <= 7 && grosze <= 100_000_000 ? grosze : null;
}

/** Task 235: "+10,00 zł" / "−10,00 zł" / "0,00 zł" — a difference with its sign. */
export function signed(hundredths: number, format: (positive: number) => string): string {
  return `${hundredths > 0 ? '+' : hundredths < 0 ? '−' : ''}${format(Math.abs(hundredths))}`;
}

/**
 * Task 236: what the form says should be in the till — with cash put in or taken out (or, task
 * 547, gift vouchers sold for cash), the whole sum and its parts; otherwise just what the cash
 * visits brought.
 */
export function expectedParts(
  view: TillClose,
):
  | { kind: 'visits'; visits: number }
  | { kind: 'withMovements'; total: number; visits: number; cashIn: number; cashOut: number } {
  return view.movements.length === 0 && view.vouchersCashGrosze === 0
    ? { kind: 'visits', visits: view.visitsCashGrosze }
    : {
        kind: 'withMovements',
        total: view.expectedCashGrosze,
        visits: view.visitsCashGrosze,
        cashIn: view.cashInGrosze,
        cashOut: view.cashOutGrosze,
      };
}

/** Task 236: a movement can be saved with an amount above zero and a reason. */
export function movementReady(amount: number | null, note: string): boolean {
  return amount !== null && amount > 0 && note.trim() !== '';
}

/**
 * Task 552: "Bez gotówki — sprawdź z terminalem i kontem: Karta 130,00 zł (wizyty: 2) · …" —
 * what the day brought by card, BLIK, transfer or another way; null when nothing.
 */
export function otherPaymentsLine(
  view: TillClose,
  t: Dictionary,
  money: (hundredths: number) => string,
): string | null {
  if (view.otherPayments.length === 0) return null;
  const rows = view.otherPayments.map((row) => {
    const parts = [
      row.visits > 0 ? fill(t.day.tillOtherVisits, { n: String(row.visits) }) : null,
      row.vouchers > 0 ? fill(t.day.tillOtherVouchers, { n: String(row.vouchers) }) : null,
    ].filter(Boolean);
    return fill(t.day.tillOtherRow, {
      method: t.visit.paymentMethods[row.method],
      sum: money(row.totalGrosze),
      parts: parts.join(', '),
      // Orders collected from the shop have neither visits nor vouchers to count.
    }).replace(' ()', '');
  });
  return `${t.day.tillOther} ${rows.join(' · ')}`;
}

export type PendingMovement = {
  ids: string[];
  kind: 'in' | 'out';
  amountGrosze: number;
  note: string;
};

/** A matching row already present before submission is not evidence of this write. */
export function movementAppeared(rows: TillClose['movements'], pending: PendingMovement) {
  return rows.some(
    (row) =>
      !row.tipAppointmentId &&
      !row.voucherRefund &&
      !pending.ids.includes(row.id) &&
      row.kind === pending.kind &&
      row.amountGrosze === pending.amountGrosze &&
      row.note.trim() === pending.note,
  );
}

export function movementKey() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `till-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

type CountBody =
  paths['/v1/organizations/{orgId}/locations/{locationId}/reports/till-close']['put']['requestBody']['content']['application/json'];

// BusinessApi.closeTill is also used for fiscal settlements and omits the version.
export function saveTillCount(
  api: BusinessApi,
  salon: { orgId: string; locationId: string },
  body: CountBody & { expectedClosedAt: string | null },
) {
  return api['authed']<TillClose>(
    'PUT',
    `/v1/organizations/${encodeURIComponent(salon.orgId)}/locations/${encodeURIComponent(salon.locationId)}/reports/till-close`,
    body,
  );
}

export function isGrosze(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function isTillAmount(value: unknown): value is number {
  return isGrosze(value) && value >= 0;
}

// A terminal can refund more than it collected today, up to the returned voucher balance.
export function validOtherPayment(row: TillClose['otherPayments'][number]) {
  return (
    isGrosze(row?.totalGrosze) &&
    (row.totalGrosze >= 0 ||
      (isGrosze(row.vouchersGrosze) && row.totalGrosze >= row.vouchersGrosze)) &&
    ['card', 'blik', 'transfer', 'other'].includes(row.method)
  );
}

/** Reject incomplete reports before rendering them or using them to retry a write. */
export function requireTillReport(view: TillClose, date: string): TillClose {
  const close = view?.close;
  const needsBreakdown = !!view?.movements?.length || !!view?.vouchersCashGrosze;
  if (
    view?.date !== date ||
    typeof view.currency !== 'string' ||
    !/^[A-Za-z]{3}$/.test(view.currency) ||
    !isTillAmount(view.visitsCashGrosze) ||
    !isTillAmount(view.vouchersCashGrosze) ||
    [view.bonusesGrosze, view.visitsProductsGrosze, view.visitsVoucherGrosze].some(
      (amount) => amount !== undefined && !isTillAmount(amount),
    ) ||
    !Array.isArray(view.otherPayments) ||
    !view.otherPayments.every(validOtherPayment) ||
    !Array.isArray(view.movements) ||
    !view.movements.every(
      (row) =>
        isTillAmount(row?.amountGrosze) &&
        typeof row.note === 'string' &&
        typeof row.id === 'string' &&
        (row.kind === 'in' || row.kind === 'out'),
    ) ||
    ((needsBreakdown || close || view.expectedCashGrosze !== undefined) &&
      !isGrosze(view.expectedCashGrosze)) ||
    ((needsBreakdown || view.cashInGrosze !== undefined) && !isTillAmount(view.cashInGrosze)) ||
    ((needsBreakdown || view.cashOutGrosze !== undefined) && !isTillAmount(view.cashOutGrosze)) ||
    (close !== null &&
      (!isTillAmount(close?.countedCashGrosze) ||
        !isGrosze(close.expectedCashGrosze) ||
        !isGrosze(close.differenceGrosze) ||
        close.differenceGrosze !== close.countedCashGrosze - close.expectedCashGrosze ||
        typeof close.closedAt !== 'string' ||
        !Number.isFinite(Date.parse(close.closedAt)) ||
        (close.note !== null && typeof close.note !== 'string')))
  )
    throw new Error('Invalid till report');
  return view;
}
