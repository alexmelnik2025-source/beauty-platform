import { expect, it } from 'vitest';
import { outsideHours } from '../src/outsideHours';
type Schedule = NonNullable<Parameters<typeof outsideHours>[1]>;
const date = '2027-03-28';
const zone = 'Europe/Warsaw';
function calendar(day: object) {
  return {
    staff: [{ id: 'a', displayName: 'Anna', days: [{ date, ...day }] }],
    timeOff: [],
  } as unknown as Schedule;
}
const free = calendar({ intervals: [] });
it.each([
  {},
  { staff: [{ id: 'a' }] },
  calendar({}),
  calendar({ intervals: [{ start: '08:00' }] }),
  calendar({ intervals: [{ start: '08:00', end: '25:00' }] }),
  { staff: free.staff },
  { ...free, timeOff: [{ staffId: 'a' }] },
])('does not treat incomplete data as a day off (%j)', (input) => {
  expect(outsideHours(true, input as Schedule, 'a', date, zone, 30)).toBeNull();
});
it('allows authorized manual times on a day off across midnight and the spring gap', () => {
  expect(outsideHours(false, free, 'a', date, zone, 30)).toBeNull();
  const day = outsideHours(true, free, 'a', date, zone, 30)!;
  expect(day).toMatchObject({ before: null, after: null });
  expect(day.start('0000')).toBe('2027-03-27T23:00:00.000Z');
  expect(day.start('02:30')).toBeNull();
  expect(day.start('03:00')).toBe(date + 'T01:00:00.000Z');
  expect(day.start('24:00')).toBeNull();
});
it('counts elapsed minutes through the repeated hour and stops at midnight', () => {
  const date = '2027-10-31';
  const day = outsideHours(
    true,
    calendar({ date, intervals: [{ start: '01:00', end: '24:00' }] }),
    'a',
    date,
    zone,
    90,
  )!;
  expect(day.start('02:30')).toBeNull();
  expect(day.start('22:30')).toBeNull();
  expect(day.start('22:35')).toBe(date + 'T21:35:00.000Z');
  expect(day.after).toBeNull();
});
it.each([NaN, Infinity, Number.MAX_VALUE])('rejects unusable duration %s', (minutes) => {
  expect(
    outsideHours(
      true,
      calendar({ intervals: [{ start: '09:00', end: '17:00' }] }),
      'a',
      date,
      zone,
      minutes,
    ),
  ).toBeNull();
});
