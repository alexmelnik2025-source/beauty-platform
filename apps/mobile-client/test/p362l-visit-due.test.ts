import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { bookedVisitApi, visitPrice } from '../src/bookedVisit';
import { visitDue } from '../src/visitDue';

function openBooking() {
  const request = vi.fn<typeof fetch>();
  const api = new ClientApi('', { get: async () => null, set: async () => {} }, request);
  return { request, booking: bookedVisitApi(api, 'link', vi.fn()) };
}

const overnight = {
  id: 'one',
  status: 'confirmed',
  timezone: 'Europe/Warsaw',
  date: '2027-03-27',
  time: '23:45',
  start: '2027-03-27T22:45:00Z',
  end: '2027-03-27T23:15:00Z',
  service: { id: 'cut', name: 'Cut', durationMinutes: 30, priceGrosze: 10000 },
  discountGrosze: 1500,
};

it('keeps the salon start date and charges once for a visit ending after midnight', async () => {
  const { request, booking } = openBooking();
  request.mockResolvedValueOnce(Response.json(overnight));

  const visit = await booking.appointment('one');
  expect(visit).toMatchObject(overnight);
  expect(visitPrice(visit)).toBe(8500);
  expect(visitDue(visit, 799)).toBe(9299);
});

it('sends distinct instants for the two Warsaw 02:15 slots when clocks go back', async () => {
  const { request, booking } = openBooking();
  const slot = { ...overnight, date: '2027-10-31', time: '02:15' };
  const first = { ...slot, start: '2027-10-31T00:15:00Z', end: '2027-10-31T00:45:00Z' };
  const second = { ...slot, start: '2027-10-31T01:15:00Z', end: '2027-10-31T01:45:00Z' };
  request.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(second));

  await expect(booking.reschedule('one', first.start, 'early')).resolves.toMatchObject(first);
  await expect(booking.reschedule('one', second.start, 'late')).resolves.toMatchObject(second);
  expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { start: first.start },
    { start: second.start },
  ]);
});

it('uses the settled bonus on a past visit spanning the spring clock change', async () => {
  const request = vi.fn<typeof fetch>();
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, request);
  request.mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  await api.restore();
  const booking = bookedVisitApi(api, 'link', vi.fn());
  const completed = {
    ...overnight,
    status: 'completed',
    canChange: false,
    date: '2024-03-31',
    time: '01:45',
    start: '2024-03-31T00:45:00Z',
    end: '2024-03-31T01:15:00Z',
    reservedBonusGrosze: 0,
    paidBonusGrosze: 2300,
  };
  request.mockResolvedValueOnce(Response.json(completed));

  const visit = await booking.appointment('one');
  expect(request.mock.calls[1]?.[0]).toBe('/v1/client/appointments/one');
  expect(visit).toMatchObject(completed);
  expect(visitDue(visit)).toBe(6200);
});

it('allows cancellation with an unknown timezone and retains the original slot', async () => {
  const { request, booking } = openBooking();
  const original = { ...overnight, timezone: 'Unknown/Salon' };
  const cancelled = { ...original, status: 'cancelled', canChange: false };
  request
    .mockResolvedValueOnce(Response.json(original))
    .mockResolvedValueOnce(Response.json(cancelled));

  const visit = await booking.appointment('one');
  expect(visit.timezone).toBe(original.timezone);
  expect(visitDue(visit)).toBe(8500);
  await expect(booking.cancel(visit.id, 'cancel-one')).resolves.toMatchObject(cancelled);
  expect(request.mock.calls[1]?.[0]).toBe('/v1/public/appointments/link/cancel');
});
