import { describe, expect, it } from 'vitest';
import type { Availability, Calendar, ServiceList } from '../src/api';
import {
  activeServices,
  freeTimes,
  localToInstant,
  slotShortage,
  walkInDays,
} from '../src/newVisit';

const date = '2027-01-01';
const midnight: Availability = {
  timezone: 'Europe/Warsaw',
  serviceId: 'cut',
  durationMinutes: 30,
  slots: [
    {
      date,
      time: '00:00',
      start: '2026-12-31T23:00:00Z',
      staffIds: ['ola'],
      discountPercent: null,
    },
  ],
};

describe('new visits at salon midnight', () => {
  it('keeps midnight on the salon day even when UTC is still in December', () => {
    expect(walkInDays(date)).toEqual([date, '2026-12-31']);
    expect(freeTimes(midnight, 'ola', '2026-12-31')).toEqual([]);
    expect(freeTimes(midnight, 'ola', date)).toEqual([
      { time: '00:00', start: '2026-12-31T23:00:00Z' },
    ]);
  });

  it.each([
    ['Europe/Warsaw', '2026-12-31T23:00:00.000Z'],
    ['America/New_York', '2027-01-01T05:00:00.000Z'],
    ['Asia/Kathmandu', '2026-12-31T18:15:00.000Z'],
  ])('converts a walk-in at midnight in %s', (zone, expected) => {
    expect(localToInstant(date, '00:00', zone)).toBe(expected);
  });

  it('allows an exact fit and counts only minutes beyond the midnight shift end', () => {
    const calendar = {
      location: { timezone: midnight.timezone },
      staff: [{ id: 'ola', days: [{ date, intervals: [{ start: '16:00', end: '24:00' }] }] }],
      appointments: [],
      blocks: [],
      timeOff: [],
    } as unknown as Calendar;
    expect(slotShortage(calendar, 'ola', date, '23:30', 30)).toBeNull();
    expect(slotShortage(calendar, 'ola', date, '23:30', 45)).toEqual({
      missing: 15,
      until: '24:00',
      endOfShift: true,
    });
  });
});

describe('incomplete service responses', () => {
  it('keeps rescheduling slots for the requested specialist and day without service metadata', () => {
    const response = { slots: midnight.slots } as Availability;
    expect(freeTimes(response, 'ola', date)).toEqual([
      { time: '00:00', start: '2026-12-31T23:00:00Z' },
    ]);
    expect(freeTimes(response, 'other', date)).toEqual([]);
    expect(freeTimes(response, 'ola', '2026-12-31')).toEqual([]);
  });

  it.each([0, -1, NaN, Infinity])(
    'rejects an explicit duration of %s even without service metadata',
    (durationMinutes) => {
      const response = { slots: midnight.slots, durationMinutes } as Availability;
      expect(freeTimes(response, 'ola', date)).toEqual([]);
    },
  );

  it('offers no times when availability omits the duration but includes slots', () => {
    const { timezone, serviceId, slots } = midnight;
    expect(freeTimes({ timezone, serviceId, slots } as Availability, 'ola', date)).toEqual([]);
  });

  it('offers no services for an empty or missing list', () => {
    expect(activeServices([])).toEqual([]);
    expect(activeServices(null as unknown as ServiceList)).toEqual([]);
  });

  it('keeps bookable services when another entry is missing its staff list', () => {
    const cut = { id: 'cut', name: 'Cut', active: true, durationMinutes: 30, staffIds: ['ola'] };
    const services = [{ ...cut, id: 'other', staffIds: undefined }, cut] as unknown as ServiceList;
    expect(activeServices(services)).toEqual([cut]);
  });
});
