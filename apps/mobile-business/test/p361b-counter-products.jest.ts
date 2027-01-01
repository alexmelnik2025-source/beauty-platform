import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type CounterProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { useCounterProducts } from '../src/screens/useCounterProducts';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
const oil: CounterProduct = {
  id: 'oil',
  name: 'Oil',
  priceGrosze: 1200,
  available: 1,
  barcode: null,
  catalogProductId: null,
};
let state: ReturnType<typeof useCounterProducts>;
function Catalog() {
  state = useCounterProducts(api, t, salon);
  return null;
}

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('keeps an empty catalog on refresh failure and clears the error before retry completes', async () => {
  let finish!: (items: CounterProduct[]) => void;
  const retry = new Promise<CounterProduct[]>((resolve) => {
    finish = resolve;
  });
  jest
    .spyOn(api, 'counterProducts')
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(retry);
  await act(async () => root.render(createElement(Catalog)));
  expect(state).toMatchObject({ products: [], error: null });
  await act(async () => {
    expect(await state.load()).toBeNull();
  });
  expect(state).toMatchObject({ products: [], error: t.error.network });
  let pending!: ReturnType<typeof state.load>;
  await act(async () => {
    pending = state.load();
  });
  expect(state).toMatchObject({ products: [], error: null });
  await act(async () => {
    finish([oil]);
    expect(await pending).toEqual([oil]);
  });
  expect(state).toMatchObject({ products: [oil], error: null });
});

it('never restores sold stock when a post-sale read times out and retry finds no products', async () => {
  jest.useFakeTimers();
  let finish!: (items: CounterProduct[]) => void;
  const delayed = new Promise<CounterProduct[]>((resolve) => {
    finish = resolve;
  });
  jest
    .spyOn(api, 'counterProducts')
    .mockResolvedValueOnce([oil])
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce([]);
  await act(async () => root.render(createElement(Catalog)));
  expect(state.products).toEqual([oil]);
  let pending!: ReturnType<typeof state.load>;
  await act(async () => {
    pending = state.load(true);
  });
  expect(state).toMatchObject({ products: null, error: null });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await pending).toBeNull();
  });
  expect(state).toMatchObject({ products: null, error: t.error.network });
  await act(async () => {
    expect(await state.load()).toEqual([]);
  });
  await act(async () => {
    finish([oil]);
  });
  expect(state).toMatchObject({ products: [], error: null });
});
