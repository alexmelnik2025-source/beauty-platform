import { expect, it, jest } from '@jest/globals';
import { ClientApi, type Hold } from '../src/api';

it('quotes a protected hold, sends the chosen amount on confirmation and can release it before the visit', async () => {
  const fetcher = jest
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ availableGrosze: 2400 }));
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, fetcher);
  await api.restore();
  const hold = { holdId: 'h', holdToken: 'token' } as Hold;
  await expect(api.visitBonus(hold)).resolves.toMatchObject({ availableGrosze: 2400 });
  await api.confirmBookingSignedIn(
    hold,
    { name: 'Anna', phone: '+48600100200', acceptTerms: true, marketingConsent: false },
    'pl',
    undefined,
    false,
    2400,
  );
  await api.reserveBonus('h', 0);
  const writes = fetcher.mock.calls
    .slice(-3)
    .map(([url, options]) => ({ url, body: JSON.parse(String(options?.body)) }));
  expect(writes).toMatchObject([
    { url: '/v1/client/holds/h/bonus', body: { holdToken: 'token' } },
    { url: '/v1/client/holds/h/confirm', body: { bonusGrosze: 2400 } },
    { url: '/v1/client/appointments/h/bonus', body: { amountGrosze: 0 } },
  ]);
});
