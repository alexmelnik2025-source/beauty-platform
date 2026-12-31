import { useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type MarketBasket } from '../src/api';
import { quantityOf, SharedBasket } from '../src/screens/market/sharedBasket';
import { savedReducer, useSavedProducts } from '../src/screens/market/useSavedProducts';
import { useSharedBasket } from '../src/screens/market/useSharedBasket';
import { marketRequests } from '../src/storage';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/config', () => ({ WEB_URL: '' }));
const reducer = vi.hoisted(() => vi.fn());
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useEffectEvent: (fn: unknown) => fn,
  useReducer: reducer,
  useState: vi.fn(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const empty: MarketBasket = {
  revision: 8,
  country: 'PL',
  currency: 'PLN',
  parts: [],
  unavailable: [],
  totalGrosze: 0,
  calculation: null,
};

function client() {
  return new ClientApi('', { get: async () => null, set: async () => {} });
}

function basketFor(api: ClientApi) {
  return new SharedBasket({
    api,
    personId: 'anna',
    store: marketRequests,
    guest: [],
    onMerged: vi.fn(),
    onEnded: vi.fn(),
  });
}

it('keeps the last basket until a removed offer can be refreshed safely', async () => {
  const api = client();
  const previous: MarketBasket = {
    ...empty,
    revision: 7,
    unavailable: [
      {
        marketOfferId: 'oil',
        name: 'Oil',
        salon: 'One',
        quantity: 2,
        reason: 'not_offered',
      },
    ],
  };
  const broken = {
    ...previous,
    unavailable: [{ ...previous.unavailable[0]!, marketOfferId: '  ' }],
  };
  vi.spyOn(api, 'marketBasket')
    .mockResolvedValueOnce(previous)
    .mockResolvedValueOnce(broken)
    .mockResolvedValueOnce(empty);
  const write = vi.spyOn(api, 'setBasketItem').mockRejectedValue(new ApiError(404, 'gone'));
  const shared = basketFor(api);

  await shared.load();
  await shared.change('oil', (n) => n - 1);
  expect(write).toHaveBeenCalledWith('oil', 1, 7);
  expect(shared.snapshot().failure?.during).toBe('change');
  expect(shared.snapshot().basket).toEqual(previous);

  await shared.load();
  expect(quantityOf(shared.snapshot().basket, 'oil')).toBe(0);
  shared.snapshot().failure?.retry();
  await shared.load();
  expect(write).toHaveBeenCalledTimes(1);
  expect(shared.snapshot()).toMatchObject({
    basket: empty,
    notice: 'BASKET_CHANGED',
    failure: undefined,
    unsupported: false,
  });
});

it('refreshes after a removed offer without switching to a guest basket', async () => {
  const api = client();
  vi.spyOn(api, 'marketBasket')
    .mockResolvedValueOnce(empty)
    .mockResolvedValue({ ...empty, revision: 9 });
  vi.spyOn(api, 'setBasketItem').mockRejectedValue(new ApiError(404, 'gone'));
  const shared = basketFor(api);

  expect(await shared.change('oil', () => 1)).toBe(true);
  expect(shared.snapshot()).toMatchObject({
    basket: { revision: 9 },
    notice: 'GONE',
    unsupported: false,
    failure: undefined,
  });
});

it('ignores a late 401 from the previous account but handles the current one', async () => {
  const api = client();
  const ended = vi.fn();
  const setActions = vi.fn();
  vi.mocked(useState).mockReturnValue([undefined, setActions]);
  let rejectOld!: (reason: Error) => void;
  const old = new Promise<MarketBasket>((_, reject) => {
    rejectOld = reject;
  });
  const denied = new ApiError(401, 'expired');
  vi.spyOn(api, 'marketBasket')
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(denied);

  function signIn(id: string) {
    useSharedBasket(api, id, () => [], vi.fn(), ended);
    const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
    const actions: SharedBasket = setActions.mock.calls.at(-1)![0];
    return { actions, cleanup };
  }

  const anna = signIn('anna');
  await vi.waitFor(() => expect(api.marketBasket).toHaveBeenCalledTimes(1));
  const pending = anna.actions.load();
  anna.cleanup?.();
  const eva = signIn('eva');
  await eva.actions.load();
  rejectOld(denied);
  await pending;
  expect(ended).not.toHaveBeenCalled();
  expect(eva.actions.snapshot().basket).toEqual(empty);
  await eva.actions.load();
  expect(ended).toHaveBeenCalledTimes(1);
  eva.cleanup?.();
});

it('saves all hearts when storage recovers after failed reads and writes', async () => {
  const denied = new Error('Storage disabled');
  const getItem = vi.fn(() => {
    throw denied;
  });
  const setItem = vi.fn().mockImplementationOnce(() => {
    throw denied;
  });
  vi.stubGlobal('localStorage', { getItem, setItem });
  let state: ReturnType<typeof savedReducer> = { ids: [], loaded: false, dirty: false };
  const dispatch = (action: Parameters<typeof savedReducer>[1]) => {
    state = savedReducer(state, action);
  };
  function render() {
    reducer.mockReturnValue([state, dispatch]);
    vi.mocked(useEffect).mockClear();
    const products = useSavedProducts();
    const [read, write] = vi.mocked(useEffect).mock.calls;
    if (!state.loaded) read![0]();
    write![0]();
    return products;
  }

  render();
  await vi.waitFor(() => expect(state.loaded).toBe(true));
  expect(getItem).toHaveBeenCalledWith('beauty.market.saved');
  expect(setItem).not.toHaveBeenCalled();
  render().toggle('oil');
  const saved = render();
  await vi.waitFor(() => expect(setItem).toHaveBeenCalledTimes(1));
  expect(saved.ids).toEqual(['oil']);
  saved.toggle('soap');
  render();
  await vi.waitFor(() => expect(setItem).toHaveBeenCalledTimes(2));
  expect(setItem).toHaveBeenLastCalledWith('beauty.market.saved', '["oil","soap"]');
});
