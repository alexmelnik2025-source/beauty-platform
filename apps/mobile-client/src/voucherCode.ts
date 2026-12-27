import type { PublicGiftVoucher } from './api';
import type { Dictionary } from './i18n';

/** Spaces and dashes are separators in a printed voucher code. */
export function voucherLookupCode(input: string): string | null {
  const code = input.replace(/\s/g, '');
  const compact = code.replace(/-/g, '');
  if (!/^[A-Za-z0-9]{4,20}$/.test(compact)) return null;
  // The API also accepts printed dashes, up to 20 characters in the URL segment.
  return (code.length <= 20 ? code : compact).toUpperCase();
}

export function voucherStatus(status: PublicGiftVoucher['status'], t: Dictionary): string {
  return {
    active: t.voucherCheck.statusActive,
    used: t.voucherCheck.statusUsed,
    expired: t.voucherCheck.statusExpired,
    cancelled: t.voucherCheck.statusCancelled,
  }[status];
}
