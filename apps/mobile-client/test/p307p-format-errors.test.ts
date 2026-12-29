import { expect, it, vi } from 'vitest';
import { ApiError, type ClientVisitSummary } from '../src/api';
import { formFailure, validationField } from '../src/errors';
import { formatMoment, visitSummaryLines } from '../src/format';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

it('does not substitute the phone zone for a missing salon zone', () => {
  const instant = '2027-03-28T22:30:00Z';
  expect(formatMoment(instant, undefined as unknown as string, 'en')).toBe('—');
  expect(formatMoment(instant, 'Europe/Warsaw', 'en')).toContain('29 March');
});

it.each(LOCALES)(
  'keeps the %s visit count without an invalid date or incomplete total',
  (locale) => {
    const words = DICTIONARIES[locale].visits;
    const summary = { completed: 2, salons: 1, firstVisitAt: null, spent: [] };
    const expected = visitSummaryLines(summary, words, locale);
    const payment = { currency: 'PLN', amountGrosze: 1250, visits: 1 };
    for (const spent of [[], undefined, [payment, null], [payment, { currency: 'EUR' }]]) {
      const partial = { ...summary, firstVisitAt: '2027-02-29T12:00:00Z', spent };
      expect(visitSummaryLines(partial as unknown as ClientVisitSummary, words, locale)).toEqual(
        expected,
      );
    }
  },
);

it('selects the first correctable error in the server response', () => {
  const error = new ApiError(400, '', 'VALIDATION_ERROR', [
    null,
    { path: 'other' },
    { path: 'email' },
    { path: 'phone' },
  ]);
  expect(validationField(error, ['name', 'phone', 'email'])).toBe('email');
});

it('rejects a late response even when the timer callback is delayed', async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    const request = Promise.withResolvers<string>();
    const retry = vi.fn();
    const t = DICTIONARIES.uk;
    const result = withNetworkTimeout(request.promise).catch((error: unknown) =>
      formFailure(error, t, retry),
    );
    clock.mockReturnValue(30_101);
    request.resolve('stale');
    await expect(result).resolves.toEqual({ message: t.error.network, retry });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});
