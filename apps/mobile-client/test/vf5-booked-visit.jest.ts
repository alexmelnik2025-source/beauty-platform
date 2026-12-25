import { expect, it, jest } from '@jest/globals';
import { ApiError, ClientApi, type VisitProducts } from '../src/api';
import { bookedVisitApi, missingProducts } from '../src/bookedVisit';
import { LOCALES } from '../src/i18n';
import { bookingDoneWords } from '../src/screens/booking/bookingDoneWords';

const unauthorized = () => Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

async function open(...answers: Response[]) {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  for (const answer of answers) fetcher.mockResolvedValueOnce(answer);
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, fetcher);
  await api.restore();
  const ended = jest.fn();
  const visit = bookedVisitApi(api, 'to/ken', ended);
  const calls = () =>
    fetcher.mock.calls.slice(1).map(([url, init]) => {
      const headers = new Headers(init?.headers);
      return {
        url,
        method: init?.method,
        key: headers.get('idempotency-key'),
        session: headers.has('authorization'),
      };
    });
  return { api, visit, ended, calls };
}

it('changes the visit with the session of a signed-in client', async () => {
  const { visit, ended, calls } = await open(Response.json({}), Response.json({}));
  await visit.reschedule('visit', '2027-01-12T12:00:00Z', 'move-key');
  await visit.cancel('visit', 'cancel-key');
  const base = '/v1/client/appointments/visit';
  expect(calls()).toEqual([
    { url: base + '/reschedule', method: 'POST', key: 'move-key', session: true },
    { url: base + '/cancel', method: 'POST', key: 'cancel-key', session: true },
  ]);
  expect(ended).not.toHaveBeenCalled();
});

it('goes on by the token, with the same key, when the session has ended', async () => {
  const { visit, ended, calls } = await open(
    unauthorized(),
    ...Array.from({ length: 5 }, () => Response.json({})),
  );
  await visit.cancel('visit', 'cancel-key');
  await visit.appointment('visit');
  await visit.visitProducts('visit');
  await visit.reserveProduct('visit', 'wax');
  await visit.unreserveProduct('visit', 'r1');
  const base = '/v1/public/appointments/to%2Fken';
  expect(ended).toHaveBeenCalledTimes(1);
  expect(calls()).toEqual([
    {
      url: '/v1/client/appointments/visit/cancel',
      method: 'POST',
      key: 'cancel-key',
      session: true,
    },
    { url: base + '/cancel', method: 'POST', key: 'cancel-key', session: false },
    { url: base, method: 'GET', key: null, session: false },
    { url: base + '/products', method: 'GET', key: null, session: false },
    { url: base + '/products', method: 'POST', key: null, session: false },
    { url: base + '/products/r1', method: 'DELETE', key: null, session: false },
  ]);
});

it('does not repeat a refused or lost change by the token', async () => {
  const late = Response.json({ error: { code: 'TOO_LATE_TO_CHANGE' } }, { status: 409 });
  const { visit, ended, calls } = await open(late);
  await expect(visit.cancel('visit', 'key')).rejects.toBeInstanceOf(ApiError);
  expect(calls()).toHaveLength(1);
  expect(ended).not.toHaveBeenCalled();
});

it('never uses the session of another person who signed in meanwhile', async () => {
  const { api, visit, calls } = await open(Response.json({ locale: 'pl' }), Response.json({}));
  await api.restore();
  await visit.appointment('visit');
  expect(calls().at(-1)).toMatchObject({
    url: '/v1/public/appointments/to%2Fken',
    session: false,
  });
});

it('finds what was chosen but is not held, whatever the lost answers said', () => {
  const row = (productId: string, quantity: number, status = 'reserved') =>
    ({ productId, quantity, status }) as VisitProducts['reservations'][number];
  const data = (...reservations: VisitProducts['reservations']) =>
    ({ reservations }) as VisitProducts;
  const chosen = ['wax', 'wax', 'oil'];
  expect([...missingProducts(chosen, data(row('wax', 1), row('wax', 1), row('oil', 1)))]).toEqual(
    [],
  );
  expect([...missingProducts(chosen, data(row('wax', 1), row('oil', 1, 'cancelled')))]).toEqual([
    ['wax', 1],
    ['oil', 1],
  ]);
  expect([...missingProducts([], data(row('wax', 2)))]).toEqual([]);
});

it.each(LOCALES)('has every label of the last booking screen in %s', (locale) => {
  for (const text of Object.values(bookingDoneWords[locale])) expect(text.trim()).not.toBe('');
});
