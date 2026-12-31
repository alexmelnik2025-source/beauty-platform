import type { PublicGiftVoucher } from './api';
import type { Dictionary } from './i18n';

/** Spaces and dashes are separators in a printed voucher code. */
export function compactVoucherCode(input: string): string | null {
  if (typeof input !== 'string') return null;
  const compact = input.replace(/[\s-]/g, '');
  return /^[A-Za-z0-9]{4,20}$/.test(compact) ? compact.toUpperCase() : null;
}

export function voucherLookupCode(input: string): string | null {
  const compact = compactVoucherCode(input);
  if (!compact) return null;
  const code = input.replace(/\s/g, '');
  // The API also accepts printed dashes, up to 20 characters in the URL segment.
  return code.length <= 20 ? code.toUpperCase() : compact;
}

export function voucherStatus(status: PublicGiftVoucher['status'], t: Dictionary): string {
  return {
    active: t.voucherCheck.statusActive,
    used: t.voucherCheck.statusUsed,
    expired: t.voucherCheck.statusExpired,
    cancelled: t.voucherCheck.statusCancelled,
  }[status];
}
