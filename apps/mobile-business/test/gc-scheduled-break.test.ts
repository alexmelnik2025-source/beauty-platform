import { describe, expect, it } from 'vitest';
import type { WorkingHours } from '../src/api';
import { scheduledBreak } from '../src/hours';

const hours: WorkingHours = {
  timezone: 'Europe/Warsaw',
  weekly: [
    {
      weekday: 7,
      intervals: [
        { start: '00:00', end: '04:00' },
        { start: '04:00', end: '08:00' },
        { start: '09:00', end: '12:00' },
      ],
    },
  ],
  overrides: [
    { date: '2026-04-05', intervals: [] },
    { date: '2026-04-06', intervals: [{ start: '20:00', end: '24:00' }] },
  ],
};

describe('a break in the effective salon-local shift', () => {
  it.each([
    ['2026-03-29', '02:30–04:30', 'invalid'],
    ['2026-03-29', '01:30–02:30', 'invalid'],
    ['2026-10-25', '07:30–09:30', 'outside'],
    ['2026-04-05', '03–05', 'outside'],
    ['2026-04-07', '10–11', 'outside'],
  ])('rejects %s %s at the time field', (date, text, problem) => {
    expect(scheduledBreak(hours, date, text)).toEqual({ ok: false, problem });
  });

  it.each([
    ['2026-03-29', '01:30–05:00', '2026-03-29T01:30', '2026-03-29T05:00'],
    ['2026-10-25', '02:15–02:45', '2026-10-25T02:15', '2026-10-25T02:45'],
    ['2026-04-06', '20–24', '2026-04-06T20:00', '2026-04-07T00:00'],
  ])('preserves local endpoints for %s %s', (date, text, start, end) => {
    expect(scheduledBreak(hours, date, text)).toEqual({ ok: true, range: { start, end } });
  });
});
