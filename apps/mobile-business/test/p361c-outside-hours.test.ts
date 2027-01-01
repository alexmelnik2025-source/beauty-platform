import { expect, it } from 'vitest';
import { outsideHours } from '../src/outsideHours';

const date = '2027-01-02';
const calendar = {
  staff: [
    { id: 'a', displayName: 'Anna', days: [{ date, intervals: [] }] },
    {
      id: 'b',
      displayName: 'Ben',
      days: [
        { date: '2027-01-01', intervals: [{ start: '20:00', end: '24:00' }] },
        { date, intervals: [{ start: '00:00', end: '02:00' }] },
      ],
    },
  ],
  timeOff: [],
};

it('uses the post-midnight closing time for the second part of a night shift', () => {
  const hours = outsideHours(true, calendar, 'b', date, 'Europe/Warsaw', 45)!;
  expect(hours).toMatchObject({ before: null, after: '02:00' });
  expect(hours.start('00:00')).toBeNull();
  expect(hours.start('01:15')).toBeNull();
  expect(hours.start('01:20')).toBe('2027-01-02T00:20:00.000Z');
  expect(hours.start('02:00')).toBe('2027-01-02T01:00:00.000Z');
});

it('keeps the same midnight slot outside hours for the specialist who has the day off', () => {
  const hours = outsideHours(true, calendar, 'a', date, 'Europe/Warsaw', 45)!;
  expect(hours).toMatchObject({ before: null, after: null });
  expect(hours.start('00:00')).toBe('2027-01-01T23:00:00.000Z');
});
