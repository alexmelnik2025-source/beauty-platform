import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { birthdayFields, birthdayFromFields, birthdayText, knownBirthday } from '../src/birthday';
import { formFailure } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { dialForTimeZone, normalizePhone } from '../src/phone';

it.each([
  ['Europe/Warsaw', ' 600\u202f100\u00a0200 ', '+48600100200'],
  ['Europe/Kyiv', ' +48 600 100 200 ', '+48600100200'],
  ['Europe/Kyiv', '050 123 45 67', '+380501234567'],
  ['Europe/Rome', '06 1234 5678', '+390612345678'],
  ['Europe/Warsaw', '00 44 (0) 7700 900123', '+447700900123'],
  ['Europe/Berlin', '+44 ( 0 ) 7700 900123', '+447700900123'],
  ['Europe/London', '+48 (0)12 345 678', '+48012345678'],
  ['Europe/Warsaw', '  \u00a0 ', ''],
])('normalizes %s contact %j', (zone, input, expected) => {
  const dial = dialForTimeZone(zone);
  expect(normalizePhone(input, dial)).toBe(expected);
  expect(normalizePhone(expected, dial)).toBe(expected);
});

it('accepts upcoming birthdays without a year and ignores future full dates', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
    expect(birthdayFromFields(' 29 ', '02')).toEqual({ birthday: '02-29' });
    expect(birthdayFromFields('31', '12')).toEqual({ birthday: '12-31' });
    expect(birthdayFromFields('29', '02.2028')).toEqual({ problem: 'month' });
    const birthday = '2028-02-29';
    expect(knownBirthday({ id: 'p321j', birthday })).toBeNull();
    expect(birthdayFields(birthday)).toEqual({ day: '', month: '' });
    expect(birthdayText(birthday, 'en')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['pl', '29 lutego'],
  ['en', '29 February'],
  ['uk', '29 лютого'],
  ['ru', '29 февраля'],
] as const)('shows leap day in %s', (locale, label) => {
  expect(birthdayText('02-29', locale)).toBe(label);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'uses %s server error messages and offers retry only for transient failures',
  (locale) => {
    const t = DICTIONARIES[locale];
    const retry = vi.fn();
    for (const [status, code, message] of [
      [409, 'SLOT_TAKEN', t.visit.slotTaken],
      [429, 'TOO_MANY_ATTEMPTS', t.signIn.newCodeNeeded],
      [404, 'NO_NEXT_VISIT', t.visitProducts.noNextError],
      [400, 'COUPON_EXPIRED', t.visit.couponNotAllowed],
      [404, undefined, t.error.notFound],
      [429, 'UNKNOWN', t.error.tooMany],
      [500, undefined, t.error.generic],
    ] as const) {
      expect(message.trim()).not.toBe('');
      expect(formFailure(new ApiError(status, 'Internal detail', code), t, retry)).toEqual({
        message,
      });
    }
    const failure = formFailure(new ApiError(503, ''), t, retry);
    expect(failure.message).toBe(t.error.network);
    expect(retry).not.toHaveBeenCalled();
    failure.retry?.();
    expect(retry).toHaveBeenCalledTimes(1);
  },
);
