import { expect, it } from 'vitest';
import type { Calendar, ServiceList } from '../src/api';
import { dayWindows, overview } from '../src/dayOverview';

type Visit = Calendar['appointments'][number];

function visit(date: string, start: string, end: string): Visit {
  return {
    id: 'v',
    date,
    start,
    end,
    blockedUntil: end,
    status: 'completed',
    staff: { id: 'a' },
    customer: { id: 'c' },
    priceGrosze: 4200,
  } as Visit;
}

function windows(
  date: string,
  appointments: Visit[],
  start: string,
  end: string,
  now = '2027-01-01T00:00Z',
) {
  const calendar = {
    location: { timezone: 'Europe/Warsaw' },
    appointments,
    staff: [{ id: 'a', displayName: 'Ada', days: [{ date, intervals: [{ start, end }] }] }],
  } as Calendar;
  const services = [{ active: true, durationMinutes: 30, staffIds: ['a'] }] as ServiceList;
  return dayWindows(calendar, services, date, 'a', new Date(now)).map(({ start, end }) => [
    start,
    end,
  ]);
}

it('expires an empty day at salon midnight while UTC is still on the previous date', () => {
  const now = '2027-06-30T22:00:00Z';
  expect(windows('2027-06-30', [], '23:30', '24:00', now)).toEqual([]);
  expect(windows('2027-07-01', [], '00:00', '00:30', now)).toEqual([[0, 30]]);
});

it('loses the only half-hour slot if a visit crosses local midnight by one second', () => {
  const date = '2027-06-30';
  const next = '2027-07-01';
  const atMidnight = visit(date, '2027-06-30T21:30Z', '2027-06-30T22:00Z');
  const over = visit(date, atMidnight.start, '2027-06-30T22:00:01Z');
  expect(windows(next, [atMidnight], '00:00', '00:30')).toEqual([[0, 30]]);
  expect(windows(next, [over], '00:00', '00:30')).toEqual([]);
  expect(overview([over], date, true)).toMatchObject({ visits: 1, earned: 4200 });
  expect(overview([over], next, true)).toEqual({
    visits: 0,
    arrived: 0,
    clients: 0,
    expected: 0,
    earned: 0,
  });
});

it('keeps only the middle half hour free when a visit runs from 02:45 CEST to 02:15 CET', () => {
  const date = '2027-10-31';
  const repeated = visit(date, date + 'T00:45Z', date + 'T01:15Z');
  expect(windows(date, [repeated], '02:00', '03:00')).toEqual([[135, 165]]);
});

it('ends a visit at the spring jump without offering any of the skipped hour', () => {
  const date = '2027-03-28';
  const before = visit(date, date + 'T00:30Z', date + 'T01:00Z');
  expect(windows(date, [before], '01:00', '03:30')).toEqual([
    [60, 90],
    [180, 210],
  ]);
});
