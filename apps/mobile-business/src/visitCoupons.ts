import { ApiError, type AppointmentDetail, type VisitCoupons } from './api';
import type { Dictionary } from './i18n';

/**
 * Task 343: the client's loyalty coupons and tier discount on a visit in the business app (in the
 * cabinet — the visit window, task 10d/10e). Whoever may change the visit uses one before "Paid";
 * the salon's rules are checked by the server. Tested in Vitest (test/visitCoupons.test.ts).
 */

/** Only on a booked or "came" visit of a known client that is not paid yet. */
export function mayUseCoupons(
  visit: Pick<AppointmentDetail, 'customer' | 'paidAt' | 'status'>,
  canChange: boolean,
): boolean {
  return (
    canChange &&
    typeof visit.customer?.id === 'string' &&
    visit.customer.id.trim().length > 0 &&
    visit.paidAt === null &&
    (visit.status === 'confirmed' || visit.status === 'completed')
  );
}

/** Something to show: a tier, a coupon used, or one the client could use. */
export function hasCoupons(c: VisitCoupons): boolean {
  // The card checks this inside the read promise before rendering both lists with map().
  // Reject a broken response there so the existing retry UI can recover.
  for (const list of [c.applied, c.available]) {
    if (!Array.isArray(list) || list.some((coupon) => !coupon?.id || !coupon.code))
      throw new Error('Invalid visit coupon list');
  }
  return !!c.tier || c.applied.length > 0 || c.available.length > 0;
}

/** "K7QM-4XTB" as the client says it: spaces out, upper case; 4–20 characters (the server's limits). */
export function couponCode(typed: string): string | null {
  const code = typed.replace(/\s+/g, '').replace(/[‐‑]/g, '-');
  // Validate before uppercasing: Unicode case folding can turn non-ASCII letters into ASCII.
  if (code.length < 4 || code.length > 20 || !/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(code))
    return null;
  const compact = code.replace(/-/g, '').toUpperCase();
  if (compact.length < 4) return null;
  // The API prints eight-character coupons in two groups, including when entered without a dash.
  return compact.length === 8 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : code.toUpperCase();
}

/** Why the server refused, in words; null = say the usual error. */
export function couponErrorText(error: unknown, t: Dictionary): string | null {
  if (!(error instanceof ApiError)) return null;
  const e = t.visit.coupons.error;
  switch (error.code) {
    case 'NOT_FOUND':
      return e.notFound;
    case 'COUPON_EXPIRED':
      return e.expired;
    case 'COUPON_NOT_FOR_SERVICE':
      return e.notForService;
    case 'COUPON_NOT_COMBINABLE':
      return e.notCombinable;
    case 'COUPON_NO_DISCOUNT':
    case 'TIER_NO_DISCOUNT':
      return e.noDiscount;
    case 'COUPON_NOT_ACTIVE':
      return e.notActive;
    case 'VISIT_NOT_CHANGEABLE':
      return e.notChangeable;
    default:
      return null;
  }
}
