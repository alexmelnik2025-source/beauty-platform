import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientWaitlistEntry, type Hold } from '../src/api';
import { reserveBookingProducts } from '../src/screens/BookingScreen';
import { answerOffer } from '../src/waitlistOffer';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({}));

afterEach(() => {
  vi.useRealTimers();
});

const store = { get: async () => 'session', set: async () => {} };
const entry = {
  id: 'offer',
  serviceId: 'cut',
  salon: { slug: 'studio' },
  offer: { date: '2027-01-12', time: '11:00', staffName: 'Ola' },
} as ClientWaitlistEntry;

it('replays a stalled signed-in confirmation with its original key', async () => {
  vi.useFakeTimers();
  const booked = { appointment: { id: 'visit' }, manageToken: 'token' };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockReturnValueOnce(new Promise<Response>(() => {}))
    .mockResolvedValueOnce(Response.json(booked));
  const api = new ClientApi('', store, fetch);
  await api.restore();
  const confirm = () =>
    withNetworkTimeout(
      api.confirmBookingSignedIn(
        { holdId: 'nz', holdToken: 'hold' } as Hold,
        { name: 'Anna', phone: '+48600100200', acceptTerms: true, marketingConsent: false },
        'pl',
      ),
    );
  const timeout = expect(confirm()).rejects.toThrow(TypeError);
  await vi.advanceTimersByTimeAsync(30_000);
  await timeout;
  await expect(confirm()).resolves.toEqual(booked);
  expect(
    fetch.mock.calls.slice(1).map(([, init]) => new Headers(init?.headers).get('idempotency-key')),
  ).toEqual(['confirm-signed-in-nz', 'confirm-signed-in-nz']);
});

it('counts a stalled product once and still reserves the next one', async () => {
  vi.useFakeTimers();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(new Promise<Response>(() => {}))
    .mockResolvedValueOnce(Response.json({}));
  const result = reserveBookingProducts(new ClientApi('', store, fetch), 'token', ['oil', 'wax']);
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(result).resolves.toEqual({ confirmed: 1, unconfirmed: 1 });
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).productId)).toEqual([
    'oil',
    'wax',
  ]);
});

it('propagates a 401 instead of reporting a product shortage', async () => {
  const reserveByToken = vi
    .fn<ClientApi['reserveByToken']>()
    .mockRejectedValue(new ApiError(401, 'expired'));
  await expect(
    reserveBookingProducts({ reserveByToken }, 'token', ['oil', 'wax']),
  ).rejects.toMatchObject({ status: 401 });
  expect(reserveByToken).toHaveBeenCalledTimes(1);
});

it.each(['confirm', 'decline'] as const)('bounds a stalled %s', async (action) => {
  vi.useFakeTimers();
  const api = new ClientApi('', store);
  vi.spyOn(api, 'respondToOffer').mockReturnValue(new Promise(() => {}));
  const timeout = expect(answerOffer(api, entry, action, '')).rejects.toThrow(TypeError);
  await vi.advanceTimersByTimeAsync(30_000);
  await timeout;
});

it.each([410, 409])(
  'checks the same waitlist entry after a lost response and %i',
  async (status) => {
    const api = new ClientApi('', store);
    vi.spyOn(api, 'respondToOffer')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValue(new ApiError(status, 'gone', 'OFFER_GONE'));
    vi.spyOn(api, 'waitlist')
      .mockResolvedValueOnce({ items: [{ ...entry, status: 'booked' }] })
      .mockResolvedValue({ items: [{ ...entry, status: 'waiting' }] });
    await expect(answerOffer(api, entry, 'confirm', '')).rejects.toThrow('offline');
    await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('confirm');
    await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('offerGone');
  },
);

it('requires a matching confirmed visit when the entry disappeared from the active list', async () => {
  const visit = {
    status: 'confirmed',
    salon: entry.salon,
    service: { id: 'cut' },
    staff: { displayName: 'Ola' },
    date: entry.offer!.date,
    time: '11:00',
  };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  for (const time of ['11:00', '12:00']) {
    fetch
      .mockResolvedValueOnce(Response.json({ error: { code: 'OFFER_GONE' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...visit, time }] }));
  }
  const api = new ClientApi('', store, fetch);
  await api.restore();
  await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('confirm');
  await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('offerGone');
});
