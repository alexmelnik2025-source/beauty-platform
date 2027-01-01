import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { scheduledBreak, timeOffRange } from '../src/hours';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';
import { salonChanges, salonForm } from '../src/salon';

const timezone = 'Europe/Warsaw';
const date = '2026-01-05'; // Monday
const intervals = [{ start: '00:00', end: '01:30' }];
const weekly = [{ weekday: 1, intervals }];
const night: PublicHours = {
  timezone,
  todayHours: { date: '2026-01-04', intervals: [{ start: '20:00', end: '24:00' }] },
  openingHours: weekly,
};

function statusAt(salon: PublicHours, utc: string) {
  return openStatus(salon, salonNow(Date.parse(utc), salon.timezone));
}

it('uses actual hours without a weekly table but cannot predict the next opening after closing', () => {
  const partial = { timezone, todayHours: { date, intervals } } as PublicHours;
  expect(statusAt(partial, '2026-01-05T00:29Z')).toEqual({ kind: 'open', until: '01:30' });
  expect(statusAt(partial, '2026-01-05T00:30Z')).toEqual({ kind: 'unknown' });
  expect(statusAt({ ...partial, openingHours: [] }, '2026-01-05T00:30Z')).toEqual({
    kind: 'closed',
  });
});

it('closes the overnight shift at 01:30 and waits a full week for the next Monday opening', () => {
  expect(statusAt(night, '2026-01-04T23:00Z')).toEqual({ kind: 'open', until: '01:30' });
  expect(statusAt(night, '2026-01-05T00:30Z')).toEqual({
    kind: 'opensLater',
    weekday: 1,
    inDays: 7,
    at: '00:00',
  });
});

it('cancels the after-midnight shift on a day off without removing next Monday', () => {
  const dayOff = { date, intervals: [] };
  const salon = { ...night, todayHours: dayOff };
  expect(statusAt(salon, '2026-01-04T23:15Z')).toEqual({
    kind: 'opensLater',
    weekday: 1,
    inDays: 7,
    at: '00:00',
  });
  const hours = { timezone, weekly, overrides: [dayOff] };
  expect(scheduledBreak(hours, date, '00:15-00:30')).toEqual({ ok: false, problem: 'outside' });
  expect(scheduledBreak(hours, '2026-01-12', '00:15-00:30')).toEqual({
    ok: true,
    range: { start: '2026-01-12T00:15', end: '2026-01-12T00:30' },
  });
});

it('keeps an unknown zone on unrelated edits and restores local hours once corrected', () => {
  const saved = {
    name: 'Salon',
    city: 'Warszawa',
    addressLine: 'Bema 1',
    postalCode: '01-233',
    minLeadMinutes: 0,
    bookingHorizonDays: 30,
    clientCancelDeadlineMinutes: 0,
    timezone: 'Europe/Unknown',
  } as Location;
  const form = salonForm(saved);
  expect(form.timezone).toBe(saved.timezone);
  expect(salonChanges(saved, { ...form, name: 'Studio' })).toEqual({ changes: { name: 'Studio' } });
  const salon = { ...night, timezone: form.timezone };
  const instant = Date.parse('2026-01-04T23:15Z');
  expect(todayHoursText(salon, instant)).toBe('');
  expect(
    timeOffRange(
      { timezone: form.timezone, weekly, overrides: [] },
      {
        from: date,
        to: date,
        part: null,
        note: '',
      },
    ),
  ).toEqual({ ok: false, problem: 'badRange' });
  const result = salonChanges(saved, { ...form, timezone });
  expect(result).toEqual({ changes: { timezone } });
  if ('changes' in result) {
    expect(todayHoursText({ ...salon, ...result.changes }, instant)).toBe('00:00–01:30');
  }
});

it('opens at 02:30 after the half-hour spring gap and accepts breaks only from that minute', () => {
  const timezone = 'Australia/Lord_Howe';
  const date = '2026-10-04';
  const todayHours = { date, intervals: [{ start: '02:10', end: '03:00' }] };
  const salon = { timezone, todayHours, openingHours: [] };
  expect(statusAt(salon, '2026-10-03T15:29Z')).toEqual({ kind: 'opensToday', at: '02:30' });
  expect(statusAt(salon, '2026-10-03T15:30Z')).toEqual({ kind: 'open', until: '03:00' });
  const hours = { timezone, weekly: [], overrides: [todayHours] };
  expect(scheduledBreak(hours, date, '02:29-02:45')).toEqual({ ok: false, problem: 'invalid' });
  expect(scheduledBreak(hours, date, '02:30-02:45')).toEqual({
    ok: true,
    range: { start: '2026-10-04T02:30', end: '2026-10-04T02:45' },
  });
});

it('repeats only the final ten minutes of a shift when 02:00 rolls back to 01:30', () => {
  const salon = {
    timezone: 'Australia/Lord_Howe',
    openingHours: [],
    todayHours: { date: '2026-04-05', intervals: [{ start: '01:10', end: '01:40' }] },
  };
  expect(statusAt(salon, '2026-04-04T14:40Z')).toEqual({ kind: 'opensToday', at: '01:30' });
  expect(statusAt(salon, '2026-04-04T15:00Z')).toEqual({ kind: 'open', until: '01:40' });
  expect(statusAt(salon, '2026-04-04T15:10Z')).toEqual({ kind: 'closed' });
});
