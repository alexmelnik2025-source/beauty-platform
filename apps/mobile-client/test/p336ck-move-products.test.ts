import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { View, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { Button, ErrorText } from '../src/ui';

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
const products: VisitProducts = {
  currency: 'PLN',
  canChange: false,
  reservations: [row],
  available: [],
  totalGrosze: 2400,
};

function scenario() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'visitProducts');
  const onBook = vi.fn();
  const emptyAction = vi.fn(() => null);
  const show = (visitId = 'cancelled') =>
    act(async () =>
      root.render(
        createElement(MoveProductsCard, {
          api,
          t: pl,
          locale: 'pl',
          visitId,
          serviceId: 'cut',
          staffId: null,
          onBook,
          emptyAction: createElement(emptyAction),
        }),
      ),
    );
  return { show, read, onBook, emptyAction };
}

it.each([
  ['missing currency', { currency: undefined }],
  ['missing price', { reservations: [{ ...row, totalGrosze: undefined }] }],
  ['negative price', { reservations: [{ ...row, totalGrosze: -1 }] }],
  ['fractional grosz', { reservations: [{ ...row, totalGrosze: 1.5 }] }],
  [
    'conflicting prices',
    { reservations: [row, { ...row, unitPriceGrosze: 100, totalGrosze: 200 }] },
  ],
  ['zero quantity', { reservations: [row, { ...row, id: 'bad', quantity: 0 }] }],
] as const)('requires a fresh list for %s before allowing a single transfer', async (_, patch) => {
  const { show, read, onBook, emptyAction } = scenario();
  read
    .mockResolvedValueOnce({ ...products, ...patch } as unknown as VisitProducts)
    .mockResolvedValueOnce(products);
  await show();
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).toEqual([pl.retry]);
  expect(emptyAction).not.toHaveBeenCalled();
  const retry = vi.mocked(Button).mock.lastCall![0];
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  const move = vi.mocked(Button).mock.lastCall![0];
  expect(move.label).toBe(pl.visitProducts.moveBook);
  move.onPress();
  move.onPress();
  expect(onBook.mock.calls).toEqual([
    [{ serviceId: 'cut', staffId: null, productIds: ['oil', 'oil'] }],
  ]);
});

it('keeps the empty visit after a failed read, retry and late success for the old visit', async () => {
  const { show, read, emptyAction } = scenario();
  const old = Promise.withResolvers<VisitProducts>();
  read
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce({ ...products, reservations: [], totalGrosze: 0 });
  await show('old');
  await show();
  expect(ErrorText).toHaveBeenCalled();
  await act(async () => vi.mocked(Button).mock.lastCall![0].onPress());
  await act(async () => old.resolve(products));
  expect(emptyAction).toHaveBeenCalled();
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).toEqual([pl.retry]);
});

it('groups a free item and its quantity for screen readers at 320px and 200% text', async () => {
  const { show, read } = scenario();
  read.mockResolvedValueOnce({
    ...products,
    totalGrosze: 0,
    reservations: [{ ...row, unitPriceGrosze: 0, totalGrosze: 0 }],
  });
  await show();
  const views = vi.mocked(View).mock.calls.map(([p]) => p);
  expect(views).toContainEqual(
    expect.objectContaining({ role: 'region', 'aria-label': pl.visitProducts.moveTitle }),
  );
  expect(views.find((p) => p.accessible)?.style).toContainEqual(
    expect.objectContaining({ flexDirection: 'column' }),
  );
  expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toContain(row.name + ' × 2');
});
