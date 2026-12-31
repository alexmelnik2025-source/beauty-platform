import { expect, it } from 'vitest';
import type { Availability, Calendar, NewAppointment, ServiceList, StaffList } from '../src/api';
import {
  activeServices,
  findSubmittedVisit,
  freeTimes,
  mayAddVisits,
  shortPrice,
  slotShortage,
  staffForService,
  type MyRights,
} from '../src/newVisit';
import { saveVisitLabel } from '../src/screens/visitPrimaryAction';

const date = '2026-12-31';
const at = (time: string) => `${date}T${time}:00Z`;

it('does not offer a service or time without an identifiable specialist', () => {
  const service = { active: true, durationMinutes: 30, staffIds: [' '] };
  expect(activeServices([service] as ServiceList)).toEqual([]);
  const slot = { date, time: '10:00', start: at('10:00'), staffIds: [''] };
  expect(freeTimes({ slots: [slot] } as Availability, '', date)).toEqual([]);
  const me = { role: 'staff', permissions: { createOwnAppointments: true } } as MyRights;
  expect(mayAddVisits(me, ' ')).toBe(false);
});

it('keeps only active specialists with a real service assignment from a partial list', () => {
  const owner = { role: 'owner' } as MyRights;
  const anna = { id: 'anna', active: true, serviceIds: ['cut'] };
  const team = [
    null,
    { active: true },
    { ...anna, id: '' },
    { ...anna, serviceIds: 'haircut' },
    anna,
  ] as unknown as StaffList;
  expect(staffForService(team, 'cut', owner, null)).toEqual([anna]);
  expect(staffForService(null as unknown as StaffList, 'cut', owner, null)).toEqual([]);
});

it('allows an exact fit before overlapping blocks and counts only the excess', () => {
  const calendar = {
    location: { timezone: 'UTC' },
    staff: [{ id: 'anna', days: [{ date, intervals: [{ start: '09:00', end: '13:00' }] }] }],
    appointments: [],
    blocks: [
      { staffId: 'anna', start: at('10:15'), end: at('11:00') },
      { staffId: null, start: at('10:00'), end: at('10:30') },
    ],
  } as unknown as Calendar;
  const check = (time: string, duration: number) =>
    slotShortage(calendar, 'anna', date, time, duration);
  expect(check('09:30', 30)).toBeNull();
  expect(check('09:30', 31)).toEqual({ missing: 1, until: '10:00', endOfShift: false });
  expect(check('10:45', 180)).toBeNull();
  expect(check('11:00', 121)?.missing).toBe(1);
  expect(slotShortage({ ...calendar, staff: [] }, 'anna', date, '09:30', 31)).toBeNull();
  expect(slotShortage({} as Calendar, 'anna', date, '09:30', 31)).toBeNull();
});

const body: NewAppointment = {
  staffId: 'anna',
  serviceId: 'cut',
  customerId: 'jan',
  start: at('10:00'),
};
const saved = {
  source: 'manual',
  status: 'confirmed',
  staff: { id: 'anna' },
  service: { id: 'cut' },
  customer: { id: 'jan' },
  start: at('10:00'),
  paidAt: null,
  note: null,
  paymentMethod: null,
} as Calendar['appointments'][number];

it('finds the saved visit even after an incomplete row, without matching another specialist', () => {
  const partial = { ...saved, staff: null } as unknown as typeof saved;
  const other = { ...saved, staff: { ...saved.staff, id: 'ola' } };
  expect(findSubmittedVisit([partial, other, saved], body)).toBe(saved);
  expect(findSubmittedVisit([other], body)).toBeUndefined();
  expect(() => findSubmittedVisit([partial], body)).toThrow();
});

it('does not allow a second write when a matching visit is missing its customer', () => {
  expect(() => findSubmittedVisit([{ ...saved, customer: null }], body)).toThrow();
});

it('does not retry a new client booking with incomplete contact data', () => {
  const request = {
    staffId: 'anna',
    serviceId: 'cut',
    start: at('10:00'),
    customer: { name: 'Jan', phone: '+48600500400' },
  };
  expect(() => findSubmittedVisit([saved], request)).toThrow();
});

it('keeps the save action readable when the price or currency is incomplete', () => {
  expect(shortPrice(1200, '', 'pl')).toBe('');
  expect(saveVisitLabel('Zapisz', NaN, 'PLN', 'pl')).toBe('Zapisz');
  expect(saveVisitLabel('Zapisz', 1200, '', 'pl')).toBe('Zapisz');
});
