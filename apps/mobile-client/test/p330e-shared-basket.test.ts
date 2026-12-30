import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type MarketBasket } from '../src/api';
import { SharedBasket } from '../src/screens/market/sharedBasket';
import { useSharedBasket } from '../src/screens/market/useSharedBasket';
import { marketRequests } from '../src/storage';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/config', () => ({ WEB_URL: '' }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useEffectEvent: (fn: unknown) => fn,
  useState: vi.fn(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

const saved = new Map<string, string>();
const order = { personId: 'anna', key: 'first', version: 'v1', locale: 'pl' };
const item = { marketOfferId: 'oil', quantity: 2 };
const merge = { personId: 'anna', mergeId: 'merge', items: [item] };
const empty: MarketBasket = {
  revision: 1,
  parts: [],
  unavailable: [],
  calculation: null,
  totalGrosze: 0,
  country: 'PL',
  currency: 'PLN',
};

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
});
afterEach(() => {
  saved.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function setup(initial = empty) {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'marketBasket').mockResolvedValue(initial);
  vi.spyOn(api, 'mergeBasket').mockRejectedValue(new Error('Unexpected merge'));
  vi.spyOn(api, 'orderBasket').mockRejectedValue(new Error('Unexpected order'));
  const shared = new SharedBasket({
    api,
    personId: 'anna',
    store: marketRequests,
    guest: [],
    onMerged: vi.fn(),
    onEnded: vi.fn(),
  });
  return { api, shared };
}

it.each([
  ['merge', '{'],
  ['merge', JSON.stringify({ ...merge, mergeId: '' })],
  ['merge', JSON.stringify({ ...merge, items: null })],
  ['merge', JSON.stringify({ ...merge, items: [item, null] })],
  ['merge', JSON.stringify({ ...merge, items: [{ ...item, quantity: -1 }] })],
  ['order', JSON.stringify({ ...order, key: ' ' })],
  ['order', JSON.stringify({ ...order, version: null })],
  ['order', JSON.stringify({ ...order, locale: 'unknown' })],
])('loads the empty basket without replaying corrupt %s data: %s', async (kind, raw) => {
  saved.set('beauty.market.' + kind, raw);
  const { api, shared } = setup();
  await shared.load();
  expect(api.mergeBasket).not.toHaveBeenCalled();
  expect(api.orderBasket).not.toHaveBeenCalled();
  expect(shared.snapshot()).toMatchObject({
    basket: empty,
    busy: false,
    merging: false,
    failure: undefined,
  });
});

it('queues two taps in the second salon and retries its pickup when only the first salon changed', async () => {
  function basket(revision: number, quantity: number, firstTime: string | null = null) {
    return {
      ...empty,
      revision,
      parts: [
        { salon: { slug: 'one' }, pickup: { at: firstTime }, items: [item] },
        {
          salon: { slug: 'two' },
          pickup: { at: null },
          items: [{ marketOfferId: 'soap', quantity }],
        },
      ],
    } as MarketBasket;
  }
  const { api, shared } = setup(basket(1, 4));
  const change = vi
    .spyOn(api, 'setBasketItem')
    .mockResolvedValueOnce(basket(2, 5))
    .mockResolvedValueOnce(basket(3, 6));
  const fresh = basket(4, 6, '10:00');
  const pickup = vi
    .spyOn(api, 'setBasketPickup')
    .mockRejectedValueOnce(new ApiError(409, 'changed', 'BASKET_CHANGED', undefined, fresh))
    .mockRejectedValueOnce(new ApiError(409, 'time', 'INVALID_PICKUP_TIME'));
  await shared.load();
  void shared.change('soap', (n) => n + 1);
  void shared.change('soap', (n) => n + 1);
  await shared.pickup('two', '11:00');
  expect(change.mock.calls).toEqual([
    ['soap', 5, 1],
    ['soap', 6, 2],
  ]);
  expect(pickup.mock.calls).toEqual([
    ['two', '11:00', 3],
    ['two', '11:00', 4],
  ]);
  expect(shared.snapshot().badPickup).toEqual({ slug: 'two', attempt: 1 });
});

it('does not replay a pending order when a read completes after hook cleanup', async () => {
  saved.set('beauty.market.order', JSON.stringify(order));
  const { api } = setup();
  let resolve!: (basket: MarketBasket) => void;
  vi.mocked(api.marketBasket).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const setActions = vi.fn();
  vi.mocked(useState).mockReturnValue([undefined, setActions]);
  useSharedBasket(api, 'anna', () => [], vi.fn(), vi.fn());
  const cleanup = vi.mocked(useEffect).mock.calls[0]![0]();
  const actions: SharedBasket = setActions.mock.calls[0]![0];
  await vi.waitFor(() => expect(api.marketBasket).toHaveBeenCalled());
  const pending = actions.load();
  cleanup?.();
  resolve(empty);
  await pending;
  expect(api.orderBasket).not.toHaveBeenCalled();
  expect(await marketRequests.order.get('anna')).toEqual(order);
});

it('keeps an unanswered order pending if the basket response omits the calculation', async () => {
  saved.set('beauty.market.order', JSON.stringify(order));
  const { api, shared } = setup();
  vi.mocked(api.marketBasket).mockResolvedValueOnce(
    JSON.parse('{"revision":1,"parts":[],"unavailable":[]}'),
  );
  await shared.load();
  expect(api.orderBasket).not.toHaveBeenCalled();
  expect(shared.snapshot().failure?.during).toBe('read');
  expect(shared.snapshot().basket).toBeUndefined();
  expect(await marketRequests.order.get('anna')).toEqual(order);
});
