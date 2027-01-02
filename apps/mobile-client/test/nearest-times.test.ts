import { describe, expect, it, vi } from 'vitest';
import type { ClientApi, PublicLocation, Slot } from '../src/api';
import { bookingStart, quickTime, type BookingPreset } from '../src/booking';
import { shortDay } from '../src/format';
import { forgetNearestTimes, nearestTimes, pickNearest } from '../src/nearestTimes';

const slot = (date: string, time: string, staffIds = ['nazar']): Slot => ({
  date,
  time,
  start: `${date}T${time}:00+01:00`,
  staffIds,
  discountPercent: null,
});
const now = Date.parse('2027-01-02T09:00:00+01:00');
const shown = (slots: Slot[]) => slots.map((s) => `${s.date.slice(8)} ${s.time}`);

describe('the three nearest times', () => {
  it('takes the first time of each of the nearest days', () => {
    const slots = [
      slot('2027-01-02', '08:30'), // already gone
      slot('2027-01-02', '16:40'),
      slot('2027-01-02', '16:45'),
      slot('2027-01-05', '10:00', ['other']),
      slot('2027-01-05', '11:00'),
      slot('2027-01-06', '14:30', ['other', 'nazar']),
      slot('2027-01-08', '17:00'),
    ];
    expect(shown(pickNearest(slots, 'nazar', now))).toEqual(['02 16:40', '05 11:00', '06 14:30']);
  });

  it('fills up from the same days, rather an hour apart than five minutes', () => {
    const day = ['10:00', '10:05', '11:00', '15:00'].map((time) => slot('2027-01-05', time));
    expect(shown(pickNearest(day, 'nazar', now))).toEqual(['05 10:00', '05 11:00', '05 15:00']);
    expect(shown(pickNearest(day.slice(0, 2), 'nazar', now))).toEqual(['05 10:00', '05 10:05']);
    expect(pickNearest([], 'nazar', now)).toEqual([]);
  });
});

describe('the requests', () => {
  const again = {
    slug: 'gestalt',
    serviceId: 'cut',
    staffId: 'nazar',
    timezone: 'Pacific/Honolulu',
  };
  function client(answers: Slot[][]) {
    const availability = vi.fn<ClientApi['availability']>(async () => ({
      timezone: again.timezone,
      serviceId: again.serviceId,
      slots: answers.shift() ?? [],
      durationMinutes: 60,
    }));
    return { availability, api: { availability } as unknown as ClientApi };
  }

  it('asks once when the first week has three days, in the days of the salon', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-01-02T09:00:00Z') });
    try {
      const { api, availability } = client([
        [slot('2027-01-03', '10:00'), slot('2027-01-04', '10:00'), slot('2027-01-05', '10:00')],
      ]);
      expect(await nearestTimes(api, again)).toHaveLength(3);
      // Still New Year's Day in Honolulu.
      expect(availability.mock.calls).toEqual([
        ['gestalt', { serviceId: 'cut', staffId: 'nazar', from: '2027-01-01', to: '2027-01-07' }],
      ]);
      await nearestTimes(api, again);
      expect(availability).toHaveBeenCalledTimes(1);
      forgetNearestTimes(api);
      await nearestTimes(api, again);
      expect(availability).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks at most twice and tries again after a failure', async () => {
    const { api, availability } = client([]);
    expect(await nearestTimes(api, again)).toEqual([]);
    expect(availability).toHaveBeenCalledTimes(2);
    forgetNearestTimes(api);
    availability.mockRejectedValueOnce(new TypeError('offline'));
    await expect(nearestTimes(api, again)).rejects.toThrow('offline');
    expect(await nearestTimes(api, again)).toEqual([]);
  });
});

it('opens the summary only for a signed-in client and the same specialist', () => {
  const staff = (id: string, serviceIds: string[]) => ({ id, serviceIds, displayName: id });
  const salon = (people: object[], services = [{ id: 'cut' }]) =>
    ({ services, staff: people }) as unknown as PublicLocation;
  const at = slot('2027-01-05', '10:00');
  const preset: BookingPreset = { serviceId: 'cut', staffId: 'nazar', at };
  const nazar = staff('nazar', ['cut']);
  const ola = staff('ola', ['cut']);
  const quick = (place: PublicLocation, signedIn = true, chosen = preset) =>
    quickTime(bookingStart(place, chosen), chosen, signedIn);

  expect(quick(salon([nazar, ola]))).toBe(at);
  expect(quick(salon([nazar, ola]), false)).toBeUndefined();
  expect(quick(salon([nazar]), true, { ...preset, at: undefined })).toBeUndefined();
  // The specialist left: with one colleague the ordinary way opens their times.
  expect(quick(salon([ola]))).toBeUndefined();
  expect(quick(salon([staff('nazar', []), ola]))).toBeUndefined();
  expect(quick(salon([nazar], []))).toBeUndefined();
});

it('writes the day of a time briefly, the American way in the USA', () => {
  expect(shortDay('2027-01-05', 'ru', 'Europe/Warsaw')).toBe('вт, 5 янв');
  expect(shortDay('2027-01-05', 'en', 'America/New_York')).toBe('Tue, Jan 5');
  expect(shortDay('2027-01-05', 'bg')).toBe('вт, 5 яну');
  expect(shortDay('nope', 'pl')).toBe('—');
});
