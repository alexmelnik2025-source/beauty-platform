import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FlatList, Pressable, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { changeQuantity, type BookingProduct, type BookingProducts } from '../src/bookingProducts';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { BookedProducts } from '../src/screens/booking/BookedProducts';
import { cartText } from '../src/shop';

jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    Modal: children,
    KeyboardAvoidingView: children,
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    TextInput: () => null,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    FlatList: jest.fn(
      ({
        data,
        renderItem,
      }: {
        data: BookingProduct[];
        renderItem: (args: { item: BookingProduct }) => ReactNode;
      }) => renderItem({ item: data[0]! }),
    ),
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    ActivityIndicator: () => null,
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  };
});
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({
  useVisitQuantity: () => ({}),
  VisitProductPicker: () => null,
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const t = DICTIONARIES.en;
const wax: BookingProduct = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 1250,
  available: true,
  stockQuantity: 1,
  category: null,
  catalogProductId: null,
  description: null,
};
const reserve = t.visitProducts.reserve + ': Wax';
function button(label: string) {
  const control = jest
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === label)?.[0];
  expect(control).toMatchObject({ accessibilityRole: 'button' });
  return control!;
}
const texts = () =>
  jest
    .mocked(Text)
    .mock.calls.map(([p]) => (Array.isArray(p.children) ? p.children.join('') : p.children));
async function render(node: ReactNode) {
  jest.mocked(Text).mockClear();
  jest.mocked(Pressable).mockClear();
  await act(async () => root.render(node));
}
const card = {
  locale: 'en',
  t,
  disabled: false,
  failure: null,
  retry: jest.fn(),
  change: jest.fn(),
} as const;
it('skips rows without an identity and keeps usable products in an incomplete catalog', async () => {
  await render(
    h(BookingProductsCard, {
      ...card,
      selected: [],
      items: {
        currency: 'PLN',
        previous: [null, { ...wax, id: ' ', name: 'Broken' }, wax],
      } as unknown as BookingProducts,
    }),
  );
  expect(texts()).not.toContain('Broken');
  expect(button(reserve).disabled).toBeFalsy();
});
it('does not present a partial total when a selected product is missing', async () => {
  await render(
    h(BookingProductsCard, {
      ...card,
      selected: ['wax', 'oil'],
      items: { currency: 'PLN', previous: [wax], other: [] },
    }),
  );
  expect(texts()).toContain(fill(bookingProductsWords.en.after, { amount: '—' }));
});
it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'keeps an invalid price %s out of the total but allows removal',
  async (priceGrosze) => {
    await render(
      h(BookingProductsCard, {
        ...card,
        selected: ['wax'],
        items: {
          currency: 'PLN',
          previous: [{ ...wax, stockQuantity: 2, priceGrosze }],
          other: [],
        },
      }),
    );
    expect(button(reserve).disabled).toBe(true);
    expect(button(cartText.en.decrease + ': Wax').disabled).toBeFalsy();
    expect(texts()).toContain(fill(bookingProductsWords.en.after, { amount: '—' }));
  },
);
it('uses one column at 320px and 200% and respects stock on two fast taps', async () => {
  let ids: string[] = [];
  await render(
    h(BookingProductsCard, {
      ...card,
      selected: ids,
      items: { currency: 'PLN', previous: [], other: [wax] },
      change: (product, direction) => {
        ids = changeQuantity(ids, product, direction);
      },
    }),
  );
  await act(async () => button(bookingProductsWords.en.buyMore).onPress!({} as never));
  expect(jest.mocked(FlatList).mock.calls[0]?.[0]).toMatchObject({ numColumns: 1 });
  const add = button(reserve);
  expect(add.disabled).toBeFalsy();
  add.onPress!({} as never);
  add.onPress!({} as never);
  expect(ids).toEqual(['wax']);
});

const empty: VisitProducts = {
  currency: 'PLN',
  totalGrosze: 0,
  reservations: [],
  available: [],
  canChange: false,
};
it('clears the previous visit on failure and ignores a late retry after leaving', async () => {
  const client = new ClientApi('', { get: async () => null, set: async () => {} });
  const props = {
    client,
    api: client,
    t,
    locale: 'en',
    chosen: ['wax'],
    result: { confirmed: 0, unconfirmed: 1 },
    nameOf: () => 'Wax',
    disabled: false,
  } as const;
  let finish!: (list: VisitProducts) => void;
  const read = jest
    .spyOn(client, 'visitProducts')
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  await render(h(BookedProducts, { ...props, visitId: 'first' }));
  const missing = fill(t.visitProducts.reserveUnconfirmed, { n: '1 (Wax × 1)' });
  expect(texts()).toContain(missing);
  await render(
    h(BookedProducts, { ...props, visitId: 'second', chosen: ['oil'], nameOf: () => 'Oil' }),
  );
  expect(texts().join(' ')).not.toContain('Wax');
  const retry = button(t.retry);
  await act(async () => {
    retry.onPress!({} as never);
    retry.onPress!({} as never);
  });
  expect(read.mock.calls).toEqual([['first'], ['second'], ['second']]);
  await render(null);
  await act(async () => finish(empty));
  expect(texts()).toEqual([]);
});
