import { describe, expect, it } from 'vitest';
import type { Calendar, StaffList } from '../src/api';
import {
  checkNewClient,
  clientFieldProblem,
  findSubmittedVisit,
  type MyRights,
  slotShortage,
  staffForService,
} from '../src/newVisit';

it('flags the name first on an empty form, then the phone once a name is entered', () => {
  const empty = { name: '', phone: '', email: '' };
  const result = checkNewClient(empty, '+48');
  expect(result).toEqual({ ok: false, problem: 'name' });
  if (!result.ok) {
    expect(clientFieldProblem(0, result.problem)).toBeNull();
    expect(clientFieldProblem(1, result.problem)?.field).toBe('name');
  }
  expect(checkNewClient({ ...empty, name: 'Ola' }, '+48')).toEqual({ ok: false, problem: 'phone' });
});

it('does not fall back to the current specialist for an unknown service with a similar ID', () => {
  const team = [{ id: 'ola', active: true, serviceIds: ['cut-long'] }] as StaffList;
  const me = { role: 'staff', permissions: { manageAllAppointments: false } } as MyRights;
  expect(staffForService(team, 'cut-long', me, 'ola')).toEqual(team);
  expect(staffForService(team, 'cut', me, 'ola')).toEqual([]);
});

describe('new visit between two appointments around Warsaw midnight', () => {
  const date = '2027-06-02';
  function calendar(startDate: string) {
    const staff = { id: 'ola' };
    return {
      location: { timezone: 'Europe/Warsaw' },
      staff: [{ ...staff, days: [{ date, intervals: [{ start: '00:00', end: '02:00' }] }] }],
      appointments: [
        {
          id: 'late',
          staff,
          status: 'confirmed',
          start: startDate + 'T23:45:00+02:00',
          end: date + 'T00:20:00+02:00',
        },
        {
          id: 'next',
          staff,
          status: 'confirmed',
          start: date + 'T00:45:00+02:00',
          end: date + 'T01:15:00+02:00',
        },
      ],
      blocks: [],
      timeOff: [],
    } as unknown as Calendar;
  }

  it('ignores a visit ending before it starts on the same day and still respects the next booking', () => {
    expect(slotShortage(calendar(date), 'ola', date, '00:10', 40)).toEqual({
      missing: 5,
      until: '00:45',
      endOfShift: false,
    });
  });

  it('counts only the gap after an overnight visit when both bookings start on the same UTC day', () => {
    const schedule = calendar('2027-06-01');
    expect(slotShortage(schedule, 'ola', date, '00:10', 40)).toBeNull();
    expect(slotShortage(schedule, 'ola', date, '00:20', 25)).toBeNull();
    expect(slotShortage(schedule, 'ola', date, '00:20', 30)).toEqual({
      missing: 5,
      until: '00:45',
      endOfShift: false,
    });
  });
});

it('distinguishes a missing service from a different service after a lost save response', () => {
  const request = {
    staffId: 'ola',
    serviceId: 'cut',
    customerId: 'jan',
    start: '2027-06-01T22:20:00Z',
  };
  const row = {
    start: request.start,
    staff: { id: 'ola' },
    customer: { id: 'jan' },
    source: 'manual',
    status: 'confirmed',
    note: null,
    paymentMethod: null,
    paidAt: null,
  };
  const partial = row as Calendar['appointments'][number];
  const other = { ...row, service: { id: 'colour' } } as Calendar['appointments'][number];
  expect(findSubmittedVisit([other], request)).toBeUndefined();
  expect(() => findSubmittedVisit([other, partial], request)).toThrow(
    'Incomplete calendar confirmation',
  );
});
