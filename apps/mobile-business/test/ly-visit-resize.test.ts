import { expect, it } from 'vitest';
import type { Calendar, TimeBlock } from '../src/api';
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

  // Blocked time over the visit (00:00–00:40), and another block right after it.
  const cover = (from: string, to: string, staffId: string | null = 'a') =>
    ({ id: from, staffId, start: time(from), end: time(to), deleted: false }) as TimeBlock;
  const covered = { ...calendar, appointments: [visit], blocks: [cover('00:00', '00:40', null)] };
  const long = { ...visit, end: time('00:30'), blockedUntil: time('00:35') };
  const at = (start: string, end: string, staffId?: string, of = long, blocks = covered.blocks) =>
    visitConflicts({ ...covered, blocks }, of, time(end), time(start), staffId);
  expect(at('00:10', '00:30')).toBe(false);
  expect(at('00:10', '00:15')).toBe(false);
  expect(at('00:20', '00:30')).toBe(false);
  expect(at('00:10', '00:35')).toBe(true);
  expect(at('00:05', '00:30')).toBe(true);
  // Moved inside the block, also when the old and the new time overlap, or to another specialist.
  expect(at('00:15', '00:35')).toBe(true);
  expect(at('00:05', '00:25')).toBe(true);
  expect(at('00:10', '00:30', 'b')).toBe(true);
  expect(at('00:45', '00:55')).toBe(false);
  // Only the added part counts: a block over the start does not stop a free end.
  const partly = [cover('00:00', '00:20')];
  expect(at('00:10', '00:50', 'a', long, partly)).toBe(false);
  expect(at('00:10', '00:50', 'a', long, [...partly, cover('00:52', '00:58')])).toBe(true);
  // Another visit or a day off keeps the whole time busy, as on the server.
  expect(
    visitConflicts(
      {
        ...covered,
        timeOff: [{ id: 'o', staffId: 'a', start: time('00:00'), end: time('00:40') }],
      } as Calendar,
      long,
      time('00:15'),
    ),
  ).toBe(true);
});
