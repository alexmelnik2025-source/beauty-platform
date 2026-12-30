import { expect, it, vi } from 'vitest';
import { ClientApi, type Hold, type PublicLocation, type Slot } from '../src/api';
import {
  afterBookingError,
  bookingStart,
  countdown,
  dayParts,
  priceRows,
  staffFor,
} from '../src/booking';

const cut = { id: 'cut', priceGrosze: 9000, durationMinutes: 45 };
const ola = { id: 'ola', serviceIds: ['cut'] };

it('falls back to service selection when the service list is missing', () => {
  const salon = {} as PublicLocation;
  expect(bookingStart(salon, { serviceId: 'cut' })).toEqual({
    step: 'service',
    serviceId: '',
    gone: 'service',
  });
  expect(priceRows(salon, 'cut')).toEqual([]);
});

it('ignores a QR preset and offers no prices when staff is missing', () => {
  const salon = { services: [cut] } as unknown as PublicLocation;
  expect(bookingStart(salon, { staffId: 'ola' })).toEqual({ step: 'service', serviceId: '' });
  expect(staffFor(salon, 'cut')).toEqual([]);
  expect(priceRows(salon, 'cut')).toEqual([]);
});

it('keeps only selectable specialists when some entries are incomplete', () => {
  const salon = {
    services: [null, cut],
    staff: [null, { id: 'jan' }, { serviceIds: ['cut'] }, { id: 'a', serviceIds: 'haircut' }, ola],
  } as unknown as PublicLocation;
  expect(staffFor(salon, 'cut')).toEqual([ola]);
  expect(bookingStart(salon, { serviceId: 'cut', staffId: 'jan' })).toEqual({
    step: 'time',
    serviceId: 'cut',
    staffId: 'ola',
    gone: 'staff',
  });
  expect(priceRows(salon, 'cut')).toEqual([
    { staff: [ola], priceGrosze: 9000, durationMinutes: 45 },
  ]);
});

it('keeps the specialist override after an empty price entry', () => {
  const staff = { ...ola, prices: [null, { serviceId: 'cut', priceGrosze: 8000 }] };
  const salon = { services: [cut], staff: [staff] } as unknown as PublicLocation;
  expect(priceRows(salon, 'cut')).toEqual([
    { staff: [staff], priceGrosze: 8000, durationMinutes: 45 },
  ]);
});

it('omits empty groups and uses salon midnight even on the previous UTC date', () => {
  expect(dayParts([])).toEqual([]);
  expect(dayParts([null, {}, { time: '' }] as unknown as Slot[])).toEqual([]);
  const midnight: Slot = {
    date: '2027-01-01',
    time: '00:00',
    start: '2026-12-31T23:00:00Z',
    staffIds: ['ola'],
    discountPercent: null,
  };
  expect(dayParts([midnight])).toEqual([{ part: 'morning', slots: [midnight] }]);
  const expiry = '2027-01-01T00:01:00+01:00';
  expect(countdown(expiry, Date.parse('2026-12-31T22:59:59Z'))).toBe('1:01');
  expect(countdown(expiry, Date.parse('2026-12-31T23:01:00Z'))).toBe('0:00');
});

it('stays on confirmation after a disconnect and retries the same hold with the same key', async () => {
  const booked = { appointment: { id: 'visit' }, manageToken: 'token' };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json(booked));
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, fetch);
  await api.restore();
  const confirm = () =>
    api.confirmBookingSignedIn(
      { holdId: 'slot', holdToken: 'hold' } as Hold,
      { name: 'Anna', phone: '+48600100200', acceptTerms: true, marketingConsent: false },
      'pl',
    );
  await expect(confirm().catch((error) => afterBookingError(error, 'held'))).resolves.toBe('stay');
  await expect(confirm()).resolves.toEqual(booked);
  expect(
    fetch.mock.calls.slice(1).map(([, init]) => new Headers(init?.headers).get('idempotency-key')),
  ).toEqual(['confirm-signed-in-slot', 'confirm-signed-in-slot']);
});
