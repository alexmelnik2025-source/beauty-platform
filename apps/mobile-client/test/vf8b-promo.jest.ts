import { expect, it, jest } from '@jest/globals';
import { ApiError, ClientApi, type BookedVisit, type Hold } from '../src/api';
import { bookedVisitApi, visitPrice } from '../src/bookedVisit';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { promoProblem, promoWords } from '../src/screens/booking/promoWords';

async function open(...answers: Response[]) {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  for (const answer of answers) fetcher.mockResolvedValueOnce(answer);
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, fetcher);
  await api.restore();
  const calls = () =>
    fetcher.mock.calls
      .slice(1)
      .map(([url, init]) => [init?.method, url, JSON.parse(String(init?.body))]);
  return { api, calls };
}
const hold = { holdId: 'h/1', holdToken: 'secret' } as Hold;

it('sends the code with the price the client has seen, in the same booking', async () => {
  const { api, calls } = await open(Response.json({}), Response.json({}));
  await api.promoQuote(hold, 'ZIMA20');
  await api.confirmBookingSignedIn(
    hold,
    { name: 'Anna', phone: '+48600100200', acceptTerms: true, marketingConsent: false },
    'pl',
    undefined,
    false,
    undefined,
    { code: 'ZIMA20', expectedTotalGrosze: 6400 },
  );
  expect(calls()).toEqual([
    ['POST', '/v1/client/holds/h%2F1/promo-code', { holdToken: 'secret', code: 'ZIMA20' }],
    [
      'POST',
      '/v1/client/holds/h%2F1/confirm',
      expect.objectContaining({ promoCode: { code: 'ZIMA20', expectedTotalGrosze: 6400 } }),
    ],
  ]);
});

it('uses a code on a booked visit only with the session, never by the token', async () => {
  const unauthorized = Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  const { api, calls } = await open(Response.json({ id: 'visit' }), unauthorized);
  const ended = jest.fn();
  const access = bookedVisitApi(api, 'token', ended);
  expect(access.canUsePromo()).toBe(true);
  await expect(access.applyPromo('visit', 'ZIMA20')).resolves.toEqual({ id: 'visit' });
  await expect(access.applyPromo('visit', 'ZIMA20')).rejects.toMatchObject({ status: 401 });
  expect(ended).toHaveBeenCalledTimes(1);
  expect(access.canUsePromo()).toBe(false);
  await expect(access.applyPromo('visit', 'ZIMA20')).rejects.toMatchObject({ status: 401 });
  const call = ['PUT', '/v1/client/appointments/visit/promo-code', { code: 'ZIMA20' }];
  expect(calls()).toEqual([call, call]);
});

it('counts the price from what the server returned', () => {
  const service = { priceGrosze: 8000 } as BookedVisit['service'];
  const promoCode = { code: 'ZIMA20', currency: 'PLN', discountGrosze: 1600 };
  expect(visitPrice({ service } as BookedVisit)).toBe(8000);
  expect(visitPrice({ service, promoCode } as BookedVisit)).toBe(6400);
  const signedIn = { service, promoCode, discountGrosze: 1600 } as unknown as BookedVisit;
  expect(visitPrice(signedIn)).toBe(6400);
});

it.each(LOCALES)('explains every refusal in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const words = promoWords[locale];
  for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
  expect(words.discount).toContain('{amount}');
  expect(words.newPrice).toMatch(/\{price\}.*\{button\}/);
  const texts = ['NOT_FOUND', 'EXPIRED', 'USED', 'NOT_FOR_SERVICE', 'BETTER_DISCOUNT'].map(
    (reason) => promoProblem(new ApiError(409, 'x', 'PROMO_' + reason), t, locale),
  );
  expect(new Set(texts).size).toBe(5);
  expect(texts).not.toContain(t.error.generic);
  expect(promoProblem(new ApiError(429, 'x', 'RATE_LIMITED'), t, locale)).toBe(t.error.tooMany);
  expect(promoProblem(new TypeError('x'), t, locale)).toBe(t.error.network);
});
