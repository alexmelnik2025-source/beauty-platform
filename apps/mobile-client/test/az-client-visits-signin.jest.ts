import { expect, it, jest } from '@jest/globals';
import { ApiError } from '../src/api';
import { formFailure, isCodeError } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { missingCalendarLink } from '../src/screens/visitCardWords';
import { visitRows } from '../src/screens/visitRows';

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps rejected codes distinct from retryable failures in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const rejected = new ApiError(400, 'INVALID_CODE', 'INVALID_CODE');
    const retry = jest.fn<() => void>();
    expect(isCodeError(rejected)).toBe(true);
    expect(formFailure(rejected, t, retry)).toEqual({ message: t.signIn.badCode });
    expect(formFailure(new TypeError('Failed to fetch'), t, retry)).toEqual({
      message: t.error.network,
      retry,
    });
    expect(t.visits.emptyUpcoming).not.toBe(t.visits.emptyPast);
    for (const message of [
      t.signIn.badCode,
      t.error.network,
      t.visits.emptyUpcoming,
      t.visits.emptyPast,
      missingCalendarLink[locale],
    ]) {
      expect(message).toMatch(/\S+\s+\S+/);
      expect(message).not.toMatch(/INVALID_CODE|undefined|[{}]/);
    }
  },
);

it('shows a day heading when the first visit for that day becomes visible after filtering', () => {
  const first = { date: '2026-12-17', salon: 'a' };
  const second = { ...first, salon: 'b' };
  const visits = [first, second];
  expect(visitRows(visits, 0)).toEqual([]);
  expect(visitRows(visits, 2)[1]?.startsDay).toBe(false);
  expect(
    visitRows(
      visits.filter((v) => v.salon === 'b'),
      20,
    ),
  ).toEqual([{ visit: second, startsDay: true }]);
});
