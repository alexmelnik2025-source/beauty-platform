import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { offlineWords } from '../src/screens/offlineWords';
import { daysUntil, whenText } from '../src/visitWhen';

const visit = (start: string, date: string, timezone = 'Europe/Warsaw') => ({
  start,
  date,
  timezone,
});
const when = (v: ReturnType<typeof visit>, now: string, locale: Locale = 'pl') =>
  whenText(v, locale, DICTIONARIES[locale].units, Date.parse(now));

it('counts the days by the salon’s calendar, not by hours or the phone', () => {
  const tuesday = visit('2027-01-05T09:00:00Z', '2027-01-05');
  expect(when(tuesday, '2027-01-02T07:40:00Z')).toBe('za 3 dni');
  // 23:30 UTC is already the 4th in Warsaw.
  expect(when(tuesday, '2027-01-03T23:30:00Z')).toBe('jutro');
  const york = visit('2027-01-05T15:00:00Z', '2027-01-05', 'America/New_York');
  // The 5th in Europe, still the 4th in New York.
  expect(when(york, '2027-01-05T03:00:00Z', 'en')).toBe('tomorrow');
});

it('says how long is left on the day, and only the day once the visit has begun', () => {
  const today = visit('2027-01-05T09:00:00Z', '2027-01-05');
  expect(when(today, '2027-01-05T07:40:00Z', 'ru')).toBe('Сегодня, через 1 ч 20 мин');
  expect(when(today, '2027-01-05T08:59:30Z', 'en')).toBe('Today, in 1 min');
  expect(when(today, '2027-01-05T09:10:00Z', 'en')).toBe('Today');
  // A visit over midnight has begun yesterday.
  expect(daysUntil(today, Date.parse('2027-01-06T01:00:00Z'))).toBe(0);
});

it('uses the right form of the day', () => {
  const now = '2027-01-02T07:00:00Z';
  const on = (day: string) => visit(`2027-01-${day}T09:00:00Z`, `2027-01-${day}`);
  expect(['04', '07', '23'].map((d) => when(on(d), now, 'ru'))).toEqual([
    'через 2 дня',
    'через 5 дней',
    'через 21 день',
  ]);
  expect(when(on('07'), now, 'cs')).toBe('za 5 dní');
  expect(when(on('04'), now, 'cs')).toBe('za 2 dny');
  expect(when(on('23'), now, 'ro')).toBe('peste 21 de zile');
});

it('has every language filled in', () => {
  for (const locale of LOCALES) {
    for (const now of ['2027-01-02T07:00:00Z', '2027-01-20T07:00:00Z'])
      expect(when(visit('2027-01-20T09:00:00Z', '2027-01-20'), now, locale)).not.toMatch(/[{}]/);
    expect(offlineWords[locale].from).toContain('{when}');
  }
});
