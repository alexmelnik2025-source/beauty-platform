import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { bookedVisitApi, missingProducts, visitPrice } from '../src/bookedVisit';

const midnight = {
  start: '2026-12-31T23:00:00Z',
  end: '2026-12-31T23:30:00Z',
  date: '2027-01-01',
  time: '00:00',
  timezone: 'Europe/Warsaw',
};

function delayedResponse() {
  let reply!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => {
    reply = resolve;
  });
  return { delayed, reply };
}

async function openVisit() {
  const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, request);
  request.mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  await api.restore();
  request.mockClear();
  const ended = vi.fn();
  return { api, request, ended, visit: bookedVisitApi(api, 'link', ended) };
}

it('keeps the Warsaw New Year slot and the same request key on a 401 retry', async () => {
  const { request, visit, ended } = await openVisit();
  request
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json(midnight));

  await expect(visit.reschedule('visit', midnight.start, 'move')).resolves.toEqual(midnight);
  expect(ended).toHaveBeenCalledOnce();
  expect(
    request.mock.calls.map(([url, init]) => ({
      url,
      start: JSON.parse(String(init?.body)).start,
      key: new Headers(init?.headers).get('idempotency-key'),
    })),
  ).toEqual([
    { url: '/v1/client/appointments/visit/reschedule', start: midnight.start, key: 'move' },
    { url: '/v1/public/appointments/link/reschedule', start: midnight.start, key: 'move' },
  ]);
});

it('keeps each salon date with its own response when two reads finish in reverse order', async () => {
  const { request, visit } = await openVisit();
  const beforeMidnight = {
    start: '2026-07-01T03:45:00Z',
    end: '2026-07-01T04:15:00Z',
    date: '2026-06-30',
    time: '23:45',
    timezone: 'America/New_York',
  };
  const { delayed, reply } = delayedResponse();
  request.mockReturnValueOnce(delayed).mockResolvedValueOnce(Response.json(midnight));
  const first = visit.appointment('first');
  const second = await visit.appointment('second');
  reply(Response.json(beforeMidnight));
  await expect(first).resolves.toEqual(beforeMidnight);
  expect(second).toEqual(midnight);
});

it('keeps a late midnight retry on the booking link after another sign-in', async () => {
  const { request, api, visit } = await openVisit();
  const { delayed, reply } = delayedResponse();
  request
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockResolvedValueOnce(Response.json(midnight));
  const pending = visit.reschedule('visit', midnight.start, 'move');
  await api.restore();
  reply(new Response(null, { status: 401 }));
  await expect(pending).resolves.toEqual(midnight);
  expect(api.signedIn).toBe(true);
  expect(visit.canUsePromo()).toBe(false);
  const [url, init] = request.mock.calls.at(-1)!;
  expect(url).toBe('/v1/public/appointments/link/reschedule');
  expect(new Headers(init?.headers).has('authorization')).toBe(false);
});

it('falls back to the code only when the total discount is missing', () => {
  const service = { id: 'cut', name: 'Cut', durationMinutes: 30, priceGrosze: 9000 };
  const promoCode = { code: 'WINTER', currency: 'PLN', percent: null, discountGrosze: 500 };
  expect(visitPrice({ service })).toBe(9000);
  expect(visitPrice({ service, promoCode })).toBe(8500);
  expect(visitPrice({ service, promoCode, discountGrosze: 0 })).toBe(9000);
  expect(visitPrice({ service, promoCode, discountGrosze: 1200 })).toBe(7800);
});

it('counts only whole confirmed pieces from an incomplete product list', () => {
  const chosen = ['wax', 'wax', 'oil'];
  const data = {
    reservations: [
      { productId: null, quantity: 1, status: 'reserved' },
      { productId: 'wax', quantity: 1 },
      { productId: 'wax', quantity: 0.5, status: 'reserved' },
      { productId: 'wax', quantity: -1, status: 'reserved' },
      { productId: 'wax', quantity: 1, status: 'handed' },
      { productId: 'oil', status: 'reserved' },
    ],
  } as VisitProducts;
  expect(missingProducts(chosen, { ...data, reservations: [] })).toEqual(
    new Map([
      ['wax', 2],
      ['oil', 1],
    ]),
  );
  expect(missingProducts(chosen, data)).toEqual(
    new Map([
      ['wax', 1],
      ['oil', 1],
    ]),
  );
});
