import { expect, it } from 'vitest';
import type { Calendar, WorkingHours } from '../src/api';
import { addBreak, scheduledBreak, timeOffStatus, weeklyBody, weekInputs } from '../src/hours';
import { pl } from '../src/locales/pl';
import { weekDayDescription, weekStart, weekSummary } from '../src/week';

const timezone = 'Europe/Warsaw';
const sunday = '2026-03-29';
const monday = '2026-03-23';
const full = { start: '00:00', end: '24:00' };
const hours: WorkingHours = {
  timezone,
  weekly: [{ weekday: 7, intervals: [full] }],
  overrides: [],
};

it('keeps a one-minute break before the last minute of Sunday, even after a second tap', () => {
  const pause = { start: '23:58', end: '23:59' };
  const fields = weekInputs(hours);
  const split = addBreak(fields[7]!, pause)!;
  expect(split).toBe('00:00–23:58, 23:59–24:00');
  expect(addBreak(split, pause)).toBeNull();
  expect(weeklyBody({ ...fields, 7: split })).toEqual({
    ok: true,
    days: [
      {
        weekday: 7,
        intervals: [
          { start: '00:00', end: '23:58' },
          { start: '23:59', end: '24:00' },
        ],
      },
    ],
  });
});

it.each(['24:01', '99:00', 'broken'])(
  'does not authorise a midnight break from a corrupt shift ending at %s',
  (end) => {
    const overrides = [{ date: sunday, intervals: [{ start: '23:00', end }] }];
    expect(scheduledBreak({ ...hours, overrides }, sunday, '23:45–24')).toEqual({
      ok: false,
      problem: 'outside',
    });
  },
);

it('checks the actual spring endpoints and allows a retry through local midnight', () => {
  expect(scheduledBreak(hours, sunday, '02:59–24')).toEqual({ ok: false, problem: 'invalid' });
  expect(scheduledBreak(hours, sunday, '03:00–24')).toEqual({
    ok: true,
    range: { start: '2026-03-29T03:00', end: '2026-03-30T00:00' },
  });
});

it('recognises a retry only in the first occurrence of the repeated hour', () => {
  const body = { start: '2026-10-25T02:10', end: '2026-10-25T02:40' };
  const off = {
    ...body,
    id: '1',
    note: null,
    startsAt: '2026-10-25T00:10Z',
    endsAt: '2026-10-25T00:40Z',
  };
  expect(timeOffStatus([off], body, timezone)).toBe('saved');
  expect(
    timeOffStatus(
      [{ ...off, startsAt: '2026-10-25T01:10Z', endsAt: '2026-10-25T01:40Z' }],
      body,
      timezone,
    ),
  ).toBe('available');
});

it('keeps all seven empty days from Monday when calendar lists are missing', () => {
  expect(weekStart(sunday)).toBe(monday);
  const days = weekSummary({} as Calendar, monday);
  expect(days.map((day) => day.date)).toEqual([
    '2026-03-23',
    '2026-03-24',
    '2026-03-25',
    '2026-03-26',
    '2026-03-27',
    '2026-03-28',
    '2026-03-29',
  ]);
  expect(
    days.every(
      (day) => day.visits === 0 && day.working === 0 && day.waiting === 0 && day.span === null,
    ),
  ).toBe(true);
});

it('ignores incomplete shifts and counts a split shift once in the day label', () => {
  const calendar = {
    appointments: [],
    staff: [
      {},
      { days: [{ date: sunday }] },
      { days: [{ date: sunday, intervals: [{ start: '09:00' }] }] },
      {
        days: [
          {
            date: sunday,
            intervals: [
              { start: '09:00', end: '12:00' },
              { start: '13:00', end: '24:00' },
            ],
          },
        ],
      },
    ],
  } as unknown as Calendar;
  expect(weekDayDescription(weekSummary(calendar, monday)[6]!, pl.week)).toBe(
    'Brak wizyt · pracują: 1',
  );
});

it('keeps visit counts but never lets an incomplete visit spoil the spring Sunday span', () => {
  const visit = {
    date: sunday,
    status: 'confirmed',
    time: '01:45',
    start: '2026-03-29T00:45Z',
    end: '2026-03-29T01:15Z',
  };
  const calendar = {
    location: { timezone },
    staff: [],
    appointments: [{ date: sunday, status: 'confirmed', awaitingApproval: true }, visit],
  } as unknown as Calendar;
  expect(weekSummary(calendar, monday)[6]).toEqual({
    date: sunday,
    visits: 2,
    waiting: 1,
    working: 0,
    span: '01:45–03:15',
  });
});
