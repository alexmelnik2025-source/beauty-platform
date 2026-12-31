import { describe, expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { slotShortage } from '../src/newVisit';

const evening = '2026-12-31';
const morning = '2027-01-01';
const days = [
  { date: evening, intervals: [{ start: '23:00', end: '24:00' }] },
  { date: morning, intervals: [{ start: '00:00', end: '01:00' }] },
];
const calendar = {
  location: { timezone: 'Europe/Warsaw' },
  staff: ['ola', 'jan'].map((id) => ({ id, days })),
  appointments: [
    {
      id: 'overnight',
      staff: { id: 'ola' },
      status: 'confirmed',
      start: evening + 'T23:45:00+01:00',
      end: morning + 'T00:15:00+01:00',
      blockedUntil: morning + 'T00:25:00+01:00',
    },
  ],
  blocks: [],
  timeOff: [],
} as unknown as Calendar;

describe('new visit around an overnight appointment', () => {
  it('limits the evening gap to the appointment start, before midnight', () => {
    expect(slotShortage(calendar, 'ola', evening, '23:30', 45)).toEqual({
      missing: 30,
      until: '23:45',
      endOfShift: false,
    });
  });

  // An hour would overrun either shift. A busy start must not suggest shortening it.
  it.each([
    [evening, '23:45'],
    [morning, '00:05'],
    [morning, '00:15'],
    [morning, '00:20'],
  ] as const)('reports no duration shortage for a busy start at %s %s', (date, time) => {
    expect(slotShortage(calendar, 'ola', date, time, 60)).toBeNull();
  });

  it('counts the available minutes from the exact end of cleanup', () => {
    expect(slotShortage(calendar, 'ola', morning, '00:25', 60)).toEqual({
      missing: 25,
      until: '01:00',
      endOfShift: true,
    });
  });

  it('leaves the same time available to another specialist', () => {
    expect(slotShortage(calendar, 'jan', morning, '00:05', 60)).toEqual({
      missing: 5,
      until: '01:00',
      endOfShift: true,
    });
  });
});
