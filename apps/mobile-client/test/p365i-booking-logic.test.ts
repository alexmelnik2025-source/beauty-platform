import { expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type PublicLocation, type Slot } from '../src/api';
import { afterBookingError, bookingStart, checkContact, countdown, dayParts } from '../src/booking';
import { dialForTimeZone } from '../src/phone';

it('restores the requested specialist after a partial salon response is refreshed', () => {
  const preset = { serviceId: 'cut', staffId: 'ola' };
  const partial = { services: [{ id: 'cut' }], staff: [{ id: 'ola' }] } as PublicLocation;
  expect(bookingStart(partial, preset)).toEqual({
    step: 'staff',
    serviceId: 'cut',
    gone: 'staff',
  });

  const refreshed = {
    ...partial,
    staff: ['jan', 'ola'].map((id) => ({ id, serviceIds: ['cut'] })),
  } as PublicLocation;
  expect(bookingStart(refreshed, preset)).toEqual({
    step: 'time',
    serviceId: 'cut',
    staffId: 'ola',
  });
});

it.each([
  ['600 100 200', '+48600100200'],
  ['+380 67 123 45 67', '+380671234567'],
])(
  'uses the fallback dial only for local numbers in an unknown salon zone (%s)',
  (phone, expected) => {
    const form = {
      name: 'Anna',
      phone,
      email: 'anna@example.com',
      acceptTerms: true,
      marketingConsent: false,
    };
    expect(checkContact(form, dialForTimeZone('Unknown/Salon'))).toEqual({
      ok: true,
      contact: { ...form, phone: expected },
    });
  },
);

it('reloads after the first Warsaw 02:30 has passed and can hold the second 02:30', async () => {
  const now = Date.parse('2027-10-31T02:45:00+02:00');
  const first: Slot = {
    date: '2027-10-31',
    time: '02:30',
    start: '2027-10-31T00:30:00Z',
    staffIds: ['ola'],
    discountPercent: null,
  };
  const second = { ...first, start: '2027-10-31T01:30:00Z' };
  const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
    const { start } = JSON.parse(String(init?.body));
    if (Date.parse(start) <= now) {
      return Response.json({ error: { code: 'SLOT_TAKEN' } }, { status: 409 });
    }
    return Response.json({ start, expiresAt: '2027-10-31T02:55:00+02:00' });
  });
  const api = new ClientApi('', { get: async () => null, set: async () => {} }, fetch);
  const hold = (slot: Slot) => api.hold('salon', { serviceId: 'cut', start: slot.start });
  await expect(hold(first).catch((error) => afterBookingError(error))).resolves.toBe('reloadTimes');

  const [morning] = dayParts([second]);
  const held = await hold(morning!.slots[0]!);
  expect(held.start).toBe(second.start);
  expect(countdown(held.expiresAt, now)).toBe('10:00');
});

it('keeps the selection on a failed hold and recognises an expired retry across the spring jump', async () => {
  const input = { serviceId: 'cut', start: '2027-03-28T07:00:00Z' };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ ...input, expiresAt: '2027-03-28T03:02:00+02:00' }));
  const api = new ClientApi('', { get: async () => null, set: async () => {} }, fetch);
  const retry = () => api.hold('salon', input, 'retry-same-slot');
  await expect(retry().catch((error) => afterBookingError(error))).resolves.toBe('stay');
  const held = await retry();
  expect(
    fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('idempotency-key')),
  ).toEqual(['retry-same-slot', 'retry-same-slot']);
  expect(countdown(held.expiresAt, Date.parse('2027-03-28T01:59:59+01:00'))).toBe('2:01');
  expect(countdown(held.expiresAt, Date.parse('2027-03-28T03:02:01+02:00'))).toBe('0:00');
  expect(afterBookingError(new ApiError(410, 'expired', 'HOLD_EXPIRED'), 'held')).toBe(
    'pickTimeAgain',
  );
});
