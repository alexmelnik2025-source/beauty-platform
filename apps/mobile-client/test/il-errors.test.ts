import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { formFailure } from '../src/errors';
import { DICTIONARIES, LOCALES } from '../src/i18n';

it.each(LOCALES)('uses the %s dictionary for API codes and HTTP fallbacks', (locale) => {
  const t = DICTIONARIES[locale];
  const retry = vi.fn();
  for (const [status, code, message] of [
    [401, 'INVALID_CODE', t.signIn.badCode],
    [410, 'CODE_EXPIRED', t.signIn.newCodeNeeded],
    [400, 'CODE_NOT_SENT', t.signIn.newCodeNeeded],
    [429, 'TOO_MANY_ATTEMPTS', t.signIn.newCodeNeeded],
    [409, 'TOO_LATE_TO_CHANGE', t.visit.tooLate],
    [409, 'SLOT_TAKEN', t.visit.slotTaken],
    [404, 'NO_NEXT_VISIT', t.visitProducts.noNextError],
    [409, 'COUPON_EXPIRED', t.visit.couponNotAllowed],
    [403, 'BOOKING_PHONE_ONLY', t.error.bookByPhone],
    [403, 'BOOKING_PAY_FIRST', t.error.payFirst],
    [409, 'TOO_MANY_FAVORITES', t.favorites.tooMany],
    [404, 'UNKNOWN', t.error.notFound],
    [429, 'UNKNOWN', t.error.tooMany],
    [400, 'UNKNOWN', t.error.generic],
  ] as const) {
    expect(formFailure(new ApiError(status, 'Raw server message', code), t, retry)).toEqual({
      message,
    });
  }
  const timeout = new DOMException('Deadline expired', 'TimeoutError');
  expect(formFailure(timeout, t, retry)).toEqual({ message: t.error.network, retry });
  const cancelled = Object.assign(new TypeError('Request cancelled'), { name: 'AbortError' });
  expect(formFailure(cancelled, t, retry).retry).toBeUndefined();
});
