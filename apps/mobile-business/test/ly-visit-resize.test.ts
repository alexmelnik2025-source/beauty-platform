import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { visitConflicts } from '../src/calendarTouch';

it('moves the cleanup buffer and allows adjacent intervals when resizing', () => {
  const date = '2027-01-02';
  const staff = {
    id: 'a',
    displayName: 'Anna',
    days: [{ date, intervals: [{ start: '00:00', end: '01:00' }] }],
  };
  const time = (value: string) => date + 'T' + value + ':00+01:00';
  const visit: Calendar['appointments'][number] = {
    id: 'visit',
    start: time('00:10'),
    end: time('00:15'),
    blockedUntil: time('00:20'),
    staff,
    service: { id: 'cut', name: 'Strzyżenie' },
    status: 'confirmed',
    date,
    time: '00:10',
    locationId: 'salon',
    source: 'manual',
    customer: null,
    priceGrosze: null,
    discountGrosze: null,
    coupons: [],
    tierDiscount: null,
    staffChosenByClient: false,
    firstVisit: true,
    durationMinutes: 5,
    bufferMinutes: 5,
    note: null,
    wishes: { mood: null, drink: null, note: null },
    holdExpiresAt: null,
    awaitingApproval: false,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    paidAt: null,
    paymentMethod: null,
    tipGrosze: 0,
    version: 1,
    createdAt: time('00:00'),
  };
  const calendar: Calendar = {
    from: date,
    to: date,
    location: {
      id: 'salon',
      name: 'Salon',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 5,
    },
    staff: [staff],
    timeOff: [],
    blocks: [],
    appointments: [
      visit,
      {
        ...visit,
        id: 'next',
        start: time('00:30'),
        end: time('00:40'),
        blockedUntil: time('00:45'),
      },
    ],
  };
  expect(visitConflicts(calendar, visit, time('00:25'))).toBe(false);
  expect(visitConflicts(calendar, visit, time('00:30'))).toBe(true);
  expect(visitConflicts(calendar, visit, time('00:30'), time('00:25'), 'b')).toBe(false);
  expect(visitConflicts(calendar, visit, time('00:30'), time('00:25'), 'a')).toBe(true);
  const later = {
    ...visit,
    id: 'later',
    start: time('00:40'),
    end: time('00:50'),
    blockedUntil: time('00:50'),
  };
  expect(visitConflicts(calendar, later, time('00:55'))).toBe(true);
  expect(visitConflicts(calendar, { ...later, start: time('00:45') }, time('00:55'))).toBe(false);
});
