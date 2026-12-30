import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { View, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { Button } from '../src/ui';

vi.mock('react-native', () => ({
  View: vi.fn(({ children }: { children: ReactNode }) => children),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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

vi.mock('../src/screens/useLargeText', () => vi.importActual('../src/screens/useLargeText.native'));

const row = {
  id: 'one',
  name: 'Olejek do włosów i brody',
  productId: 'oil',
  quantity: 2,
  status: 'reserved',
  unitPriceGrosze: 1200,
  totalGrosze: 2400,
  photoId: null,
  createdAt: '2027-07-01T00:00:00Z',
} as const;

async function show(reservations: VisitProducts['reservations']) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'visitProducts')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue({
      currency: 'PLN',
      canChange: false,
      reservations,
      available: [],
      totalGrosze: 2400,
    });
  const onBook = vi.fn();
  const emptyAction = vi.fn(() => null);
  await act(async () =>
    root.render(
      createElement(MoveProductsCard, {
        api,
        locale: 'pl',
        t: pl,
        visitId: 'cancelled',
        serviceId: 'cut',
        staffId: null,
        emptyAction: createElement(emptyAction),
        onBook,
      }),
    ),
  );
  expect(emptyAction).not.toHaveBeenCalled();
  const retry = vi.mocked(Button).mock.lastCall![0];
  expect(retry.label).toBe(pl.retry);
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read.mock.calls).toEqual([['cancelled'], ['cancelled']]);
  return { onBook, emptyAction };
}

it('rebooks once without staff after retry, counting each waiting reservation once', async () => {
  vi.useFakeTimers();
  const { onBook, emptyAction } = await show([
    row,
    row,
    { ...row, id: 'two', status: 'cancelled' },
  ]);
  expect(emptyAction).not.toHaveBeenCalled();
  const book = vi.mocked(Button).mock.lastCall![0];
  expect(book.label).toBe(pl.visitProducts.moveBook);
  book.onPress();
  book.onPress();
  expect(onBook.mock.calls).toEqual([
    [{ serviceId: 'cut', staffId: null, productIds: ['oil', 'oil'] }],
  ]);
  vi.advanceTimersByTime(500);
  book.onPress();
  expect(onBook).toHaveBeenCalledTimes(2);
});

it('offers ordinary rebooking when only cancelled products remain after retry', async () => {
  const { emptyAction, onBook } = await show([{ ...row, status: 'cancelled' }]);
  expect(emptyAction).toHaveBeenCalled();
  expect(onBook).not.toHaveBeenCalled();
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).not.toContain(
    pl.visitProducts.moveBook,
  );
});

it('stacks the accessible product name and price at 320 px with 200% text', async () => {
  await show([row]);
  const product = vi.mocked(View).mock.calls.find(([p]) => p.accessible)?.[0];
  expect(product?.style).toContainEqual(
    expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
  );
  expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toContain(row.name + ' × 2');
});
