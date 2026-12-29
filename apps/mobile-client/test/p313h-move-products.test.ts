import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActivityIndicator } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  Text: vi.fn(() => null),
  ActivityIndicator: vi.fn(() => null),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));

// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const empty: VisitProducts = {
  currency: 'PLN',
  canChange: true,
  reservations: [],
  available: [],
  totalGrosze: 0,
};
const products: VisitProducts = {
  ...empty,
  totalGrosze: 2400,
  reservations: [
    {
      id: 'reservation',
      name: 'Olejek',
      productId: 'oil',
      quantity: 2,
      status: 'reserved',
      unitPriceGrosze: 1200,
      totalGrosze: 2400,
      photoId: null,
      createdAt: '2026-12-01T10:00:00Z',
    },
  ],
};

function client() {
  return new ClientApi('', { get: vi.fn(), set: vi.fn() });
}

const emptyAction = vi.fn(() => null);
const onBook = vi.fn();
function show(api: ClientApi) {
  return act(async () =>
    root.render(
      createElement(MoveProductsCard, {
        api,
        t: pl,
        locale: 'pl',
        visitId: 'old',
        serviceId: 'cut',
        staffId: null,
        onBook,
        emptyAction: createElement(emptyAction),
      }),
    ),
  );
}

const row = products.reservations[0]!;
it.each([
  ['missing list', {}],
  ['missing reservation', { reservations: [null] }],
  ['missing product ID', { reservations: [{ ...row, productId: undefined }] }],
  ['fractional quantity', { reservations: [{ ...row, quantity: 1.5 }] }],
  ['quantity above the reservation limit', { reservations: [{ ...row, quantity: 4294967296 }] }],
  ['missing status', { reservations: [{ ...row, status: undefined }] }],
  ['missing reservation ID', { reservations: [row, { ...row, id: undefined }] }],
] as const)('offers a fresh retry for %s without losing products', async (_, result) => {
  const api = client();
  const read = vi
    .spyOn(api, 'visitProducts')
    .mockResolvedValueOnce(result as unknown as VisitProducts)
    .mockResolvedValueOnce(products);
  await show(api);
  expect(emptyAction).not.toHaveBeenCalled();
  expect(ErrorText).toHaveBeenCalled();
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).toEqual([pl.retry]);
  await act(async () => vi.mocked(Button).mock.lastCall![0].onPress());
  expect(read).toHaveBeenCalledTimes(2);
  const move = vi.mocked(Button).mock.lastCall![0];
  expect(move.label).toBe(pl.visitProducts.moveBook);
  move.onPress();
  expect(onBook).toHaveBeenCalledWith({
    serviceId: 'cut',
    staffId: null,
    productIds: ['oil', 'oil'],
  });
});

it('hides the previous client’s products while the same visit loads and after failure', async () => {
  const first = client();
  const second = client();
  vi.spyOn(first, 'visitProducts').mockResolvedValue(products);
  const next = Promise.withResolvers<VisitProducts>();
  vi.spyOn(second, 'visitProducts').mockReturnValue(next.promise);
  await show(first);
  expect(vi.mocked(Button).mock.lastCall![0].label).toBe(pl.visitProducts.moveBook);
  vi.clearAllMocks();
  await show(second);
  expect(Button).not.toHaveBeenCalled();
  expect(ActivityIndicator).toHaveBeenCalled();
  await act(async () => next.reject(new TypeError()));
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).toEqual([pl.retry]);
});

it('accepts ten pieces and skips removed or handed products', async () => {
  const api = client();
  vi.spyOn(api, 'visitProducts').mockResolvedValue({
    ...products,
    reservations: [
      { ...row, id: 'removed', productId: null },
      { ...row, id: 'paid', status: 'handed' },
      { ...row, quantity: 10, totalGrosze: 12000 },
    ],
  });
  await show(api);
  vi.mocked(Button).mock.lastCall![0].onPress();
  expect(onBook).toHaveBeenCalledWith({
    serviceId: 'cut',
    staffId: null,
    productIds: Array(10).fill('oil'),
  });
});
