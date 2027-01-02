import { phoneExample } from './american';
import { OfflineError } from './network';
import { ApiError } from './api';
import type { Dictionary } from './i18n';

/** A message the person understands, in their language. */
export function errorText(error: unknown, t: Dictionary): string {
  if (error instanceof OfflineError) return '';
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'NO_INVITATION':
        return t.signIn.noInvitation;
      case 'INVALID_CODE':
      case 'CODE_EXPIRED':
      case 'CODE_NOT_SENT':
        return t.signIn.badCode;
      case 'TOO_MANY_ATTEMPTS':
        return t.error.tooMany;
      case 'CUSTOMER_EMAIL_EXISTS':
        return t.clientCard.emailExists;
      case 'CUSTOMER_PHONE_EXISTS':
        return t.clientCard.phoneExists;
      case 'COMMISSION_STEPS_SET':
        return t.reports.commissionStepsSet;
      case 'SLOT_TAKEN':
        return t.newVisit.problem.taken;
      case 'OUTSIDE_WORKING_HOURS':
        return t.newVisit.problem.outsideHours;
      case 'LOT_EXPIRED':
        return t.products.lotExpired;
      case 'PRODUCT_RESERVED':
        return t.products.reserved;
      // The server says it in the person's language, also to older versions of the app.
      case 'SALES_TAX_ADDED':
        return error.message;
      case 'VALIDATION_ERROR': {
        for (const { path } of error.details) {
          if (path === 'email' || path === 'customer.email') return t.newVisit.badEmail;
          if (path === 'phone' || path === 'customer.phone')
            return phoneExample(t.newVisit.badPhone);
          if (path === 'customer.name') return t.newVisit.badName;
        }
        break;
      }
    }
    if (error.status === 429) return t.error.tooMany;
    return t.error.generic;
  }
  return t.error.network;
}
