import { beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import {
  bookingRulesStore,
  catalogLanguagesStore,
  marketRequests,
  recentSalonsStore,
  tokenStore,
} from '../src/storage';

const secure = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const full = new Error('Could not write to SecureStore');
const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const person = { id: 'client', email: 'client@example.test', locale: 'pl' };
let api: ClientApi;
beforeEach(() => {
  vi.resetAllMocks();
  secure.getItemAsync.mockResolvedValue(null);
  secure.setItemAsync.mockRejectedValue(full);
  secure.deleteItemAsync.mockRejectedValue(full);
  api = new ClientApi('https://api.test', tokenStore, fetchFn);
});

it('signs in and books while the phone storage is full', async () => {
  fetchFn.mockResolvedValueOnce(Response.json({ token: 'session', person }));
  await expect(api.verifyCode(person.email, '123456', 'pl')).resolves.toEqual(person);
  expect(api.signedIn).toBe(true);

  fetchFn.mockResolvedValueOnce(Response.json({ appointment: { id: 'visit' } }));
  const hold = { holdId: 'held', holdToken: 'token' } as Parameters<ClientApi['releaseHold']>[0];
  await bookingRulesStore.remember(person.id, 'iris');
  await expect(
    api.confirmBookingSignedIn(
      hold,
      { name: 'Ada', phone: '+48600100200', acceptTerms: true, marketingConsent: false },
      'pl',
    ),
  ).resolves.toMatchObject({ appointment: { id: 'visit' } });
  expect(new Headers(fetchFn.mock.lastCall![1]?.headers).get('authorization')).toBe(
    'Bearer session',
  );
});

it('reports the ended session, not the storage, when the dead token cannot be removed', async () => {
  fetchFn.mockResolvedValueOnce(Response.json({ token: 'session', person }));
  await api.verifyCode(person.email, '123456', 'pl');
  fetchFn.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  await expect(api.appointments('upcoming')).rejects.toMatchObject({ status: 401 });
  expect(api.signedIn).toBe(false);
});

it('starts from empty lists and an unfinished request is still repeated until the app closes', async () => {
  secure.getItemAsync.mockResolvedValue('{"items":[');
  await expect(catalogLanguagesStore.get()).resolves.toEqual([]);
  await expect(recentSalonsStore.get()).resolves.toEqual([]);
  await expect(bookingRulesStore.accepted(person.id, 'iris')).resolves.toBe(false);
  await expect(marketRequests.order.get(person.id)).resolves.toBeUndefined();
  const order = { personId: person.id, key: 'one-order', version: '1', locale: 'pl' as const };
  await marketRequests.order.set(order);
  await expect(marketRequests.order.get(person.id)).resolves.toEqual(order);
  await expect(marketRequests.order.get('someone-else')).resolves.toBeUndefined();
});
