import { expect, it } from 'vitest';
import { canTake, timesForClient } from '../src/myWaitlist';
import { freeTimes } from '../src/newVisit';

const allDay = { windowFrom: null, windowTo: null };
const early = { time: '02:30', start: '2026-10-25T00:30:00Z' };
const late = { time: '02:30', start: '2026-10-25T01:30:00Z' };

it('ignores an absent response or client without offering a booking', () => {
  expect(timesForClient(null as never, allDay, 30)).toEqual([]);
  expect(timesForClient([early], null as never, 30)).toEqual([]);
  expect(canTake(null as never)).toBe(false);
});

it('keeps valid times around incomplete rows and rejects coerced clocks', () => {
  const rows = [null, {}, early, { time: ['02:40'] }, late];
  expect(timesForClient(rows as (typeof early)[], allDay, 30)).toEqual([early, late]);
  expect(
    timesForClient([early], { windowFrom: ['02:00'] as never, windowTo: '03:00' }, 30),
  ).toEqual([]);
});

it('deduplicates starts within a single response and keeps both Warsaw offsets on retry', () => {
  const date = '2026-10-25';
  const slots = [
    late,
    early,
    { ...early, start: '2026-10-25T02:30:00+02:00' },
    { ...early, date: '2026-10-24', start: '2026-10-24T00:30:00Z' },
  ].map((slot) => ({ date, staffIds: ['staff'], discountPercent: null, ...slot }));
  const times = freeTimes(
    { timezone: 'Europe/Warsaw', serviceId: 'cut', durationMinutes: 30, slots },
    'staff',
    date,
  );
  for (const window of [allDay, { windowFrom: '02:00', windowTo: '03:00' }]) {
    expect(timesForClient(times, window, 30)).toEqual([
      { ...early, label: '02:30 (GMT+2)' },
      { ...late, label: '02:30 (GMT+1)' },
    ]);
  }
});

it('shows a repeated clock only once when no instant is supplied', () => {
  expect(timesForClient([{ time: '10:00' }, { time: '10:00' }], allDay, 30)).toEqual([
    { time: '10:00' },
  ]);
});
