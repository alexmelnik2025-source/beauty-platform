import { describe, expect, it } from 'vitest';
import type { TimeOff } from '../src/api';
import { timeOffStatus } from '../src/hours';

const zone = 'Europe/Warsaw';

describe('adding time off across the spring clock change', () => {
  const holiday: TimeOff = {
    id: 'sunday',
    start: '2026-03-29T00:00',
    end: '2026-03-30T00:00',
    startsAt: '2026-03-28T23:00:00Z',
    endsAt: '2026-03-29T22:00:00Z',
    note: null,
  };

  it.each([
    ['2026-03-28T22:00', '2026-03-29T00:00', 'available'],
    ['2026-03-28T22:00', '2026-03-29T00:01', 'overlap'],
    ['2026-03-29T01:45', '2026-03-29T03:15', 'overlap'],
    ['2026-03-29T23:59', '2026-03-30T01:00', 'overlap'],
    ['2026-03-30T00:00', '2026-03-30T01:00', 'available'],
    ['2026-03-28T00:00', '2026-03-31T00:00', 'overlap'],
    ['2026-03-29T00:00', '2026-03-30T00:00', 'saved'],
  ])('%s to %s is %s', (start, end, result) => {
    expect(timeOffStatus([holiday], { start, end }, zone)).toBe(result);
  });

  it('distinguishes a retry from a new absence with a different note', () => {
    const body = { start: holiday.start, end: holiday.end, note: 'Urlop' };
    expect(timeOffStatus([holiday], body, zone)).toBe('overlap');
    expect(timeOffStatus([holiday, { ...holiday, id: 'retry', note: 'Urlop' }], body, zone)).toBe(
      'saved',
    );
  });
});

it('distinguishes both occurrences of an autumn break with the same clock times', () => {
  const range = { start: '2026-10-25T02:10', end: '2026-10-25T02:50' };
  const later: TimeOff = {
    ...range,
    id: 'later',
    note: null,
    startsAt: '2026-10-25T01:10:00Z',
    endsAt: '2026-10-25T01:50:00Z',
  };
  expect(timeOffStatus([later], range, zone)).toBe('available');
  expect(timeOffStatus([later], { ...range, end: '2026-10-25T03:00' }, zone)).toBe('overlap');
  expect(
    timeOffStatus(
      [{ ...later, startsAt: '2026-10-25T00:10:00Z', endsAt: '2026-10-25T00:50:00Z' }],
      range,
      zone,
    ),
  ).toBe('saved');
});
