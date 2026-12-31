import { act, createElement as h, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type UsedProducts } from '../src/api';
import type { BookingProduct } from '../src/bookingProducts';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { productCount } from '../src/screens/marketWords';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { visitProductsWords } from '../src/screens/visitProductsWords';
import { Button, Pressable } from '../src/ui';

const dimensions = { width: 320, fontScale: 2 };
vi.mock('react-native', async () => {
  const passthrough = ({ children }: { children: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    useWindowDimensions: () => dimensions,
    View: vi.fn(passthrough),
    Modal: passthrough,
    KeyboardAvoidingView: passthrough,
    Keyboard: { addListener: () => ({ remove: vi.fn() }) },
    TextInput: () => null,
    Text: vi.fn(() => null),
    FlatList: vi.fn(
      ({
        data,
        renderItem,
        ListEmptyComponent,
      }: {
        data: BookingProduct[];
        renderItem: (args: { item: BookingProduct }) => ReactNode;
        ListEmptyComponent: ReactNode;
      }) =>
        data.length
          ? data.map((item) => h(Fragment, { key: item.id }, renderItem({ item })))
          : ListEmptyComponent,
    ),
  };
});
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  Pressable: vi.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
let api: ClientApi;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(dimensions, { width: 320, fontScale: 2 });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const words = bookingProductsWords.en;
const free = {
  id: 'sample',
  name: 'Conditioner sample',
  priceGrosze: 0,
  available: true,
  photoId: null,
  brand: null,
  category: null,
  catalogProductId: null,
  description: 'Hair care',
} satisfies BookingProduct;
const catalog = Array.from({ length: 12 }, (_, i) => ({
  ...free,
  id: String(i),
  name: 'Conditioner for long hair ' + i,
  priceGrosze: 100 + i,
}));
const zero = formatPrice(0, 'PLN', 'en');
const texts = () => vi.mocked(Text).mock.calls.map(([p]) => p);
const controls = () => vi.mocked(Pressable).mock.calls.map(([p]) => p);
const buttons = () => vi.mocked(Button).mock.calls.map(([p]) => p);

async function booking(previous: BookingProduct[], other: BookingProduct[], selected: string[]) {
  await act(async () =>
    root.render(
      h(BookingProductsCard, {
        items: { currency: 'PLN', previous, other },
        t,
        locale: 'en',
        selected,
        failure: null,
        retry: vi.fn(),
        disabled: false,
        change: vi.fn(),
      }),
    ),
  );
}
async function openPicker() {
  const open = controls().find((p) => p.accessibilityLabel === words.buyMore)!;
  vi.mocked(Pressable).mockClear();
  await act(async () => open.onPress!({} as never));
}

it('opens an empty picker with an announced message and a zero summary', async () => {
  await booking([], [], []);
  expect(texts().map((p) => p.children)).not.toContain(words.previous);
  await openPicker();
  expect(texts()).toContainEqual(
    expect.objectContaining({ role: 'status', children: visitProductsWords.en.noResults }),
  );
  expect(texts().map((p) => p.children)).toContain(productCount('en', 0));
  expect(controls().map((p) => p.accessibilityLabel)).toEqual([
    words.buyMore,
    visitProductsWords.en.close,
  ]);
});

it('counts a free product and displays zero for both price and total', async () => {
  await booking([free], [], [free.id]);
  expect(texts().map((p) => p.children)).toEqual(
    expect.arrayContaining([zero, productCount('en', 1), fill(words.after, { amount: zero })]),
  );
  expect(controls()).toContainEqual(
    expect.objectContaining({
      accessibilityLabel: t.visitProducts.reserve + ': ' + free.name,
      accessibilityRole: 'button',
      disabled: false,
    }),
  );
});

it.each([
  [390, 1, 2],
  [320, 1, 1],
  [390, 2, 1],
  [320, 2, 1],
])(
  'shows all products at width %i and scale %i in %i columns',
  async (width, fontScale, columns) => {
    Object.assign(dimensions, { width, fontScale });
    await booking([], catalog, []);
    await openPicker();
    expect(vi.mocked(FlatList).mock.lastCall?.[0].numColumns).toBe(columns);
    expect(
      controls()
        .filter((p) => p.accessibilityLabel?.startsWith(t.visitProducts.reserve + ': '))
        .map((p) => p.accessibilityLabel),
    ).toEqual(catalog.map((p) => t.visitProducts.reserve + ': ' + p.name));
  },
);

const sample = { ...free, reservedForNext: false };
function list(products: UsedProducts['products']): UsedProducts {
  return {
    currency: 'PLN',
    products,
    nextVisit: null,
    rebook: { serviceId: 'cut', staffId: 'anna' },
  };
}
async function used(visitId: string) {
  await act(async () =>
    root.render(h(UsedProductsCard, { api, t, locale: 'en', visitId, onBookNext: vi.fn() })),
  );
}

it('keeps the empty visit status when a previous visit finishes loading late', async () => {
  let finish!: (data: UsedProducts) => void;
  const slow = new Promise<UsedProducts>((resolve) => {
    finish = resolve;
  });
  vi.spyOn(api, 'usedProducts').mockReturnValueOnce(slow).mockResolvedValueOnce(list([]));
  await used('old');
  await used('new');
  expect(texts()).toContainEqual(
    expect.objectContaining({
      role: 'status',
      accessibilityLiveRegion: 'polite',
      children: t.visitProducts.usedTitle + ': 0',
    }),
  );
  await act(async () => finish(list([sample])));
  expect(Button).not.toHaveBeenCalled();
  expect(texts().some((p) => Array.isArray(p.children) && p.children.includes(sample.name))).toBe(
    false,
  );
});

it('retries an incomplete list and reserves a free item once on a double tap', async () => {
  vi.spyOn(api, 'usedProducts')
    .mockResolvedValueOnce(list([{ ...sample, name: ' ' }]))
    .mockResolvedValueOnce(list([sample]));
  const reserve = vi
    .spyOn(api, 'reserveForNext')
    .mockResolvedValue(list([{ ...sample, reservedForNext: true }]));
  await used('past');
  expect(buttons().map((p) => p.label)).toEqual([t.retry]);
  await act(async () => buttons()[0]!.onPress());
  expect(texts().some((p) => Array.isArray(p.children) && p.children.includes(zero))).toBe(true);
  const save = buttons().find(
    (p) => p.a11yLabel === t.visitProducts.saveForNext + ': ' + sample.name,
  )!;
  await act(async () => {
    save.onPress();
    save.onPress();
  });
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledWith('past', sample.id);
  expect(texts()).toContainEqual(
    expect.objectContaining({ role: 'status', children: ['✓ ', t.visitProducts.chosenForNext] }),
  );
});

it('stacks every used product at 320px and 200% and labels each purchase separately', async () => {
  const products = catalog.map((p) => ({ ...p, reservedForNext: false }));
  vi.spyOn(api, 'usedProducts').mockResolvedValue(list(products));
  await used('past');
  const rows = vi
    .mocked(View)
    .mock.calls.map(([p]) => StyleSheet.flatten(p.style))
    .filter((s) => s?.flexDirection === 'column' && s.alignItems === 'stretch');
  expect(rows).toHaveLength(products.length);
  expect(
    buttons()
      .filter((p) => p.label === t.visitProducts.buy)
      .map((p) => p.a11yLabel),
  ).toEqual(products.map((p) => t.visitProducts.buy + ': ' + p.name));
  for (const product of products) {
    const title = texts().find(
      (p) => Array.isArray(p.children) && p.children.includes(product.name),
    )!;
    expect(title.numberOfLines).toBeUndefined();
    expect(title.allowFontScaling).not.toBe(false);
  }
});
