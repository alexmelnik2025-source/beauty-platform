import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActivityIndicator, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { en } from '../src/locales/en';
import { uk } from '../src/locales/uk';
import { ru } from '../src/locales/ru';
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

function scenario(locale: 'pl' | 'en' | 'uk' | 'ru' = 'pl') {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'visitProducts');
  const onBook = vi.fn();
  const emptyAction = vi.fn(() => null);
  const show = (visitId: string) =>
    act(async () =>
      root.render(
        createElement(MoveProductsCard, {
          api,
          t: { pl, en, uk, ru }[locale],
          locale,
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

const row = products.reservations[0]!;
it.each([
  { productId: 'gel' },
  { quantity: 1, totalGrosze: 1200 },
  { status: 'cancelled' as const },
  { productId: null },
])('requires a fresh list when the same reservation conflicts with %j', async (change) => {
  const { read, show, onBook, emptyAction } = scenario();
  read
    .mockResolvedValueOnce({ ...products, reservations: [row, { ...row, ...change }] })
    .mockResolvedValueOnce({
      ...products,
      reservations: [row, { ...row }, { ...row, id: 'second', quantity: 1, totalGrosze: 1200 }],
      totalGrosze: 3600,
    });
  await show('cancelled');
  expect(vi.mocked(Button).mock.calls.map(([p]) => p.label)).toEqual([pl.retry]);
  expect(ErrorText).toHaveBeenCalled();
  expect(emptyAction).not.toHaveBeenCalled();
  const retry = vi.mocked(Button).mock.lastCall![0];
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read.mock.calls).toEqual([['cancelled'], ['cancelled']]);
  const book = vi.mocked(Button).mock.lastCall![0];
  expect(book.label).toBe(pl.visitProducts.moveBook);
  book.onPress();
  book.onPress();
  expect(onBook.mock.calls).toEqual([
    [{ serviceId: 'cut', staffId: 'ola', productIds: ['oil', 'oil', 'oil'] }],
  ]);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps %s labels and ignores a late failure from another visit',
  async (locale) => {
    const t = { pl, en, uk, ru }[locale];
    const { read, show, emptyAction } = scenario(locale);
    const old = Promise.withResolvers<VisitProducts>();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(products);
    await show('old');
    expect(vi.mocked(ActivityIndicator).mock.lastCall![0]).toMatchObject({
      accessible: true,
      accessibilityRole: 'progressbar',
      accessibilityLabel: t.visitProducts.title,
    });
    await show('current');
    await act(async () => old.reject(new TypeError()));
    expect(ErrorText).not.toHaveBeenCalled();
    expect(emptyAction).not.toHaveBeenCalled();
    expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toContain(
      t.visitProducts.moveTitle,
    );
    expect(vi.mocked(Button).mock.lastCall![0].label).toBe(t.visitProducts.moveBook);
  },
);

it('checks again when returning to a visit that initially had nothing to move', async () => {
  const { read, show, emptyAction } = scenario();
  read.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty).mockResolvedValueOnce(products);
  await show('first');
  expect(emptyAction).toHaveBeenCalled();
  await show('second');
  await show('first');
  expect(read.mock.calls).toEqual([['first'], ['second'], ['first']]);
  expect(vi.mocked(Button).mock.lastCall![0].label).toBe(pl.visitProducts.moveBook);
});
