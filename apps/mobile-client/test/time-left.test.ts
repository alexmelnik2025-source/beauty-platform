import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { startsUpper, timeLeft } from '../src/timeLeft';

const visit = (start: string, date: string, timezone = 'Europe/Warsaw') => ({
  start,
  date,
  timezone,
});
const at = (locale: Locale, v: ReturnType<typeof visit>, now: string) =>
  timeLeft(v, locale, DICTIONARIES[locale].units, Date.parse(now));

it('names the hours today, tomorrow and the days after it', () => {
  const now = '2027-01-02T13:10:00+01:00';
  expect(at('ru', visit('2027-01-02T14:30:00+01:00', '2027-01-02'), now)).toBe(
    'сегодня, через 1 ч 20 мин',
  );
  expect(at('ru', visit('2027-01-02T13:10:10+01:00', '2027-01-02'), now)).toBe(
    'сегодня, через 1 мин',
  );
  expect(at('ru', visit('2027-01-03T08:00:00+01:00', '2027-01-03'), now)).toBe('завтра');
  expect(at('ru', visit('2027-01-02T13:10:00+01:00', '2027-01-02'), now)).toBeNull();
  expect(at('ru', visit('bad', 'bad'), now)).toBeNull();
});

it('counts the days of the salon, not of the phone, also over a clock change', () => {
  // Still 2 January in Honolulu: the visit on the 3rd is tomorrow there.
  const honolulu = visit('2027-01-03T20:00:00Z', '2027-01-03', 'Pacific/Honolulu');
  expect(at('en', honolulu, '2027-01-03T09:00:00Z')).toBe('tomorrow');
  // 28 March 2027 has 23 hours in Warsaw.
  const spring = visit('2027-03-29T00:15:00+02:00', '2027-03-29');
  expect(at('en', spring, '2027-03-27T23:50:00+01:00')).toBe('in 2 days');
});

it('uses the right form of "day"', () => {
  const now = '2027-01-01T12:00:00+01:00';
  const inDays = (locale: Locale, n: number) => {
    const date = new Date(Date.parse('2027-01-01') + n * 86_400_000).toISOString().slice(0, 10);
    return at(locale, visit(`${date}T12:00:00+01:00`, date), now);
  };
  expect([3, 5, 11, 21, 22].map((n) => inDays('ru', n))).toEqual([
    'через 3 дня',
    'через 5 дней',
    'через 11 дней',
    'через 21 день',
    'через 22 дня',
  ]);
  expect([3, 21].map((n) => inDays('pl', n))).toEqual(['za 3 dni', 'za 21 dni']);
  expect([3, 20].map((n) => inDays('ro', n))).toEqual(['peste 3 zile', 'peste 20 de zile']);
  expect([3, 5].map((n) => inDays('cs', n))).toEqual(['za 3 dny', 'za 5 dní']);
  expect([3, 21].map((n) => inDays('lt', n))).toEqual(['po 3 dienų', 'po 21 dienos']);
  expect([3, 21].map((n) => inDays('lv', n))).toEqual(['pēc 3 dienām', 'pēc 21 dienas']);
  expect(inDays('tr', 3)).toBe('3 gün sonra');
  for (const locale of Object.keys(DICTIONARIES) as Locale[])
    for (const n of [0, 1, 2, 5, 21, 40]) expect(inDays(locale, n) ?? '').not.toContain('{');
});

it('starts a label with a capital letter', () => {
  expect(startsUpper('через 3 дня', 'ru')).toBe('Через 3 дня');
  expect(startsUpper('3 gün sonra', 'tr')).toBe('3 gün sonra');
});
