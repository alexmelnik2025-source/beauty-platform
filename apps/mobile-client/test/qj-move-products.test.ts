import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActivityIndicator, Text } from 'react-native';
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

function scenario() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'visitProducts');
  const onBook = vi.fn();
  const emptyAction = vi.fn(() => null);
  const show = (visitId: string) =>
    act(async () =>
      root.render(
        createElement(MoveProductsCard, {
          api,
          t: pl,
          locale: 'pl',
          visitId,
          serviceId: 'cut',
          staffId: 'ola',
          onBook,
          emptyAction: createElement(emptyAction),
        }),
      ),
    );
  return { read, onBook, emptyAction, show };
}

it('loads the waiting products and books the service and specialist with every reserved piece', async () => {
  const { read, show, onBook, emptyAction } = scenario();
  read.mockResolvedValue(products);
  await show('cancelled');
  expect(read.mock.calls).toEqual([['cancelled']]);
  expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toContain('Olejek × 2');
  const book = vi.mocked(Button).mock.lastCall![0];
  expect(book.label).toBe(pl.visitProducts.moveBook);
  book.onPress();
  expect(onBook.mock.calls).toEqual([
    [{ serviceId: 'cut', staffId: 'ola', productIds: ['oil', 'oil'] }],
  ]);
  expect(emptyAction).not.toHaveBeenCalled();
});

it('offers a retry after a network timeout and ordinary rebooking when the retry finds no products', async () => {
  vi.useFakeTimers();
  const { read, show, emptyAction } = scenario();
  read.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(empty);
  await show('cancelled');
  expect(ActivityIndicator).toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(30_000).then(() => {}));
  expect(vi.mocked(ErrorText).mock.lastCall?.[0].children).toBe(pl.error.network);
  expect(emptyAction).not.toHaveBeenCalled();
  const retry = vi.mocked(Button).mock.lastCall![0];
  expect(retry.label).toBe(pl.retry);
  await act(async () => retry.onPress());
  expect(read.mock.calls).toEqual([['cancelled'], ['cancelled']]);
  expect(emptyAction).toHaveBeenCalled();
});

it('clears loaded products while fetching the next visit', async () => {
  const { read, show, emptyAction } = scenario();
  const next = Promise.withResolvers<VisitProducts>();
  read.mockResolvedValueOnce(products).mockReturnValueOnce(next.promise);
  await show('first');
  expect(vi.mocked(Button).mock.lastCall?.[0].label).toBe(pl.visitProducts.moveBook);
  vi.mocked(ActivityIndicator).mockClear();
  vi.mocked(Button).mockClear();
  await show('second');
  expect(read.mock.calls).toEqual([['first'], ['second']]);
  expect(ActivityIndicator).toHaveBeenCalled();
  expect(Button).not.toHaveBeenCalled();
  expect(emptyAction).not.toHaveBeenCalled();
  await act(async () => next.resolve(empty));
  expect(emptyAction).toHaveBeenCalled();
});
