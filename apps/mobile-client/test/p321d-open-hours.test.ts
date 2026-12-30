import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DirectorySalon, PublicLocation } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OpenNow } from '../src/OpenNow';
import { openingRows, openStatus, salonNow } from '../src/salon';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.restoreAllMocks());

const local = (utc: string) => salonNow(Date.parse(utc), 'Europe/Warsaw');
const late = { start: '22:00', end: '24:00' };
const early = { start: '00:00', end: '02:00' };
const weekend = {
  openingHours: [
    { weekday: 7, intervals: [late] },
    { weekday: 1, intervals: [early] },
  ],
  todayHours: { date: '2026-12-27', intervals: [late] },
};

it('switches from Sunday to Monday at salon midnight and excludes the closing minute', () => {
  expect(openStatus(weekend, local('2026-12-27T22:59Z'))).toEqual({ kind: 'open', until: '24:00' });
  expect(openStatus(weekend, local('2026-12-27T23:00Z'))).toEqual({ kind: 'open', until: '02:00' });
  expect(openStatus(weekend, local('2026-12-28T01:00Z'))).toEqual({
    kind: 'opensLater',
    weekday: 7,
    inDays: 6,
    at: '22:00',
  });
});

it.each([
  ['2026-03-29T00:59Z', 119, 'opensToday'],
  ['2026-03-29T01:00Z', 180, 'closed'],
  ['2026-10-25T00:30Z', 150, 'open'],
  ['2026-10-25T01:00Z', 120, 'opensToday'],
  ['2026-10-25T01:30Z', 150, 'open'],
] as const)('uses the Warsaw wall clock at %s', (utc, minute, kind) => {
  const now = local(utc);
  expect(now.minute).toBe(minute);
  const todayHours = { date: now.date, intervals: [{ start: '02:30', end: '03:00' }] };
  expect(openStatus({ openingHours: [], todayHours }, now).kind).toBe(kind);
});

function card(todayHours: unknown, locale: (typeof LOCALES)[number] = 'en') {
  return renderToStaticMarkup(
    createElement(OpenNow, {
      salon: { timezone: 'Europe/Warsaw', todayHours: todayHours as DirectorySalon['todayHours'] },
      locale,
      t: DICTIONARIES[locale],
    }),
  );
}

it.each(LOCALES)('announces midnight closing and waits for a new schedule (%s)', (locale) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T22:59Z'));
  const hours = [late];
  const t = DICTIONARIES[locale].salon;
  expect(card(hours, locale)).toContain(`aria-label="${t.openUntilMidnight}"`);
  clock.mockReturnValue(Date.parse('2026-12-27T23:00Z'));
  expect(card(hours, locale)).toBe('');
  expect(card(null, locale)).toBe('');
  expect(card([], locale)).toContain(`aria-label="${t.closedNow}"`);
});

it('does not present an unreadable schedule as a confirmed day off', () => {
  expect(card([{ start: '09:00' }, null])).toBe('');
});

it('keeps valid shifts alongside non-string times', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T22:59Z'));
  expect(card([{ start: 9, end: '17:00' }, late])).toContain(
    DICTIONARIES.en.salon.openUntilMidnight,
  );
});

it.each([
  { start: '10:60', end: '12:00' },
  { start: '12:00', end: '12:00' },
  { start: '14:00', end: '13:00' },
  { start: '15:00', end: '24:01' },
  { start: '24:00', end: '25:00' },
])('skips impossible shifts %j in the table and next opening', (invalid) => {
  const salon = { ...weekend, openingHours: [{ weekday: 1, intervals: [invalid, late] }] };
  expect(openStatus(salon, local('2026-12-28T08:00Z'))).toEqual({
    kind: 'opensToday',
    at: '22:00',
  });
  expect(openingRows(salon, 'en')[0]?.hours).toBe('22:00–24:00');
});

it('skips malformed weekly intervals when looking for the next opening', () => {
  const openingHours = [
    { weekday: 1, intervals: {} },
    { weekday: 2, intervals: [early] },
  ] as PublicLocation['openingHours'];
  expect(openStatus({ ...weekend, openingHours }, local('2026-12-28T08:00Z'))).toEqual({
    kind: 'opensLater',
    weekday: 2,
    inDays: 1,
    at: '00:00',
  });
});
