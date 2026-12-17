import { expect, test } from '@jest/globals';
import { outsideHours } from '../src/outsideHours';
import { newAppointmentBody } from '../src/newVisit';

const date = '2027-01-15';
const intervals = [
  { start: '09:00', end: '13:00' },
  { start: '14:00', end: '18:00' },
];
const calendar = {
  staff: [{ id: 'a', displayName: 'Anna', days: [{ date, intervals }] }],
  timeOff: [],
};
const zone = 'Europe/Warsaw';

test('shortcuts use the outer shift boundaries and the selected service duration', () => {
  const hours = outsideHours(true, calendar, 'a', date, zone, 60)!;
  expect(hours.before).toBe('08:00');
  expect(hours.after).toBe('18:00');
  expect(outsideHours(true, calendar, 'a', date, zone, 35)?.before).toBe('08:25');
  expect(hours.start('1325')).toBe(date + 'T12:25:00.000Z');
  expect(hours.start('17:05')).toBe(date + 'T16:05:00.000Z');
  expect(hours.start('17:00')).toBeNull();
  expect(hours.start('18:01')).toBeNull();
});

test('no controls without permission or a matching schedule', () => {
  expect(outsideHours(false, calendar, 'a', date, zone, 60)).toBeNull();
  expect(outsideHours(true, calendar, 'b', date, zone, 60)).toBeNull();
  expect(outsideHours(true, calendar, 'a', '2027-01-16', zone, 60)).toBeNull();
});

test('no shortcuts during a day off, but an authorized manual time is possible', () => {
  const absent = {
    ...calendar,
    timeOff: [
      { id: 'off', staffId: 'a', start: date + 'T06:00:00Z', end: date + 'T18:00:00Z', note: null },
    ],
  };
  const hours = outsideHours(true, absent, 'a', date, zone, 60)!;
  expect(hours.before).toBeNull();
  expect(hours.after).toBeNull();
  expect(hours.start('0935')).toBe(date + 'T08:35:00.000Z');
});

test('only explicit outside bookings request the override', () => {
  const input = {
    staffId: 'a',
    serviceId: 'cut',
    start: date + 'T17:00:00Z',
    locale: 'pl' as const,
    note: '',
    client: { id: 'b' },
    walkIn: null,
  };
  expect(newAppointmentBody(input)).not.toHaveProperty('allowOutsideHours');
  expect(newAppointmentBody({ ...input, allowOutsideHours: true }).allowOutsideHours).toBe(true);
});
