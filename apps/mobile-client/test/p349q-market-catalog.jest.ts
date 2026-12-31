import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopList, ShopProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { marketWords } from '../src/screens/marketWords';
import { initialCatalog, MarketCatalog } from '../src/screens/market/MarketCatalog';
import { PriceRange } from '../src/screens/market/PriceRange';
import { useMarketStock } from '../src/screens/market/useMarketStock';
import type { Filters } from '../src/screens/market/catalog';

type List = { data: ShopProduct[]; numColumns: number; ListHeaderComponent: ReactNode };
type Thumb = {
  accessibilityLabel: string;
  accessibilityValue: { min: number; max: number; now: number; text: string };
  onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => void;
};
let list: List;
let search: { accessibilityLabel: string; onChangeText: (query: string) => void };
let retry: (() => void) | undefined;
let status: ReactNode;
let loading: string | undefined;
let alert: ReactNode;
const thumbs = new Map<string, Thumb>();

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  FlatList: (props: List) => {
    list = props;
    retry = loading = status = undefined;
    return props.ListHeaderComponent;
  },
  ScrollView: () => null,
  View: (props: Thumb & { children?: ReactNode; accessibilityRole?: string }) => {
    if (props.accessibilityRole === 'adjustable') thumbs.set(props.accessibilityLabel, props);
    return props.children;
  },
  Text: (props: {
    children: ReactNode;
    role?: string;
    accessibilityRole?: string;
    'aria-live'?: string;
  }) => {
    if (props.role === 'status' && props['aria-live'] === 'polite') status = props.children;
    if (props.accessibilityRole === 'alert') alert = props.children;
    return null;
  },
  TextInput: (props: typeof search) => {
    search = props;
    return null;
  },
  ActivityIndicator: (props: { accessibilityLabel: string }) => {
    loading = props.accessibilityLabel;
    return null;
  },
}));
jest.mock('../src/storage', () => ({}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
jest.mock('../src/screens/market/ProductCard', () => ({ Heart: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  MarketRootMark: () => null,
  Pressable: () => null,
  Chip: () => null,
  ErrorText: () => null,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    if (label === pl.retry) retry = onPress;
    return null;
  },
}));

let root: Root;
beforeEach(() => {
  jest.useFakeTimers();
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
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  thumbs.clear();
  alert = undefined;
});

const range = { min: 100, max: 500, currency: 'PLN' };
const filters = { ...initialCatalog.filters, currency: 'PLN', min: 200, max: 250 };
function page(...prices: number[]): ShopList {
  return {
    page: 1,
    pageSize: 24,
    total: prices.length,
    products: prices.map((priceGrosze) => ({
      id: String(priceGrosze),
      name: 'Oil',
      category: 'other',
      brand: null,
      ean: null,
      description: null,
      photoId: null,
      fromPriceGrosze: priceGrosze,
      offers: [
        {
          productId: 'oil-' + priceGrosze,
          priceGrosze,
          currency: 'PLN',
          available: true,
          fulfillment: ['pickup_at_salon'],
          salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
        },
      ],
    })),
  };
}

async function start(shop: ClientApi['shop'], initial = initialCatalog) {
  const api = { shop } as ClientApi;
  const onRead = jest.fn();
  function Catalog() {
    const [state, onChange] = useState(initial);
    const stock = useMarketStock(
      api,
      false,
      'market',
      'PL',
      true,
      state.query,
      null,
      undefined,
      onRead,
    );
    return h(MarketCatalog, {
      t: pl,
      locale: 'pl',
      channel: 'market',
      items: stock.rows,
      state,
      onChange,
      busy: stock.busy,
      failure: stock.failure,
      onRetry: stock.retry,
      onMore: stock.loadMore,
      basket: new Map(),
      saved: [],
      onOpen: jest.fn(),
      onBack: jest.fn(),
      onSave: jest.fn(),
      onToggle: jest.fn(),
      onCart: jest.fn(),
    });
  }
  await act(async () => root.render(h(Catalog)));
  await advance();
  return onRead;
}
async function advance() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(250);
  });
}

it('announces empty stock only after a double retry completes successfully', async () => {
  const pending = Promise.withResolvers<ShopList>();
  const shop = jest
    .fn<ClientApi['shop']>()
    .mockRejectedValueOnce(new Error())
    .mockReturnValue(pending.promise);
  await start(shop);
  expect(status).toBeUndefined();
  act(() => {
    retry!();
    retry!();
  });
  await advance();
  expect(shop).toHaveBeenCalledTimes(2);
  expect(loading).toBe(pl.shop.title);
  expect(retry).toBeUndefined();
  expect(status).toBeUndefined();
  await act(async () => pending.resolve(page()));
  expect(loading).toBeUndefined();
  expect(status).toBe(pl.shop.empty);
});

it.each([199, 251])(
  'keeps price limits across an empty search and a single offer at %i',
  async (price) => {
    const late = Promise.withResolvers<ShopList>();
    const shop = jest
      .fn<ClientApi['shop']>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(page(price))
      .mockResolvedValueOnce(page(250));
    await start(shop, { ...initialCatalog, filters, priceBounds: range, query: 'old' });
    expect(search.accessibilityLabel).toBe(pl.shop.search);
    act(() => search.onChangeText('123'));
    expect(status).toBeUndefined();
    await advance();
    expect(list.data).toEqual([]);
    expect(status).toBe(pl.shop.noMatch);
    act(() => search.onChangeText('1234'));
    await advance();
    expect(shop.mock.calls.map(([query]) => query?.q)).toEqual(['old', '123', '1234']);
    // Server-side code matches need not contain the query in the card title.
    expect(list.data.map((card) => card.id)).toEqual(['catalog-250']);
    expect(list.numColumns).toBe(1);
    await act(async () => late.resolve(page(210)));
    expect(list.data.map((card) => card.id)).toEqual(['catalog-250']);
  },
);

it('does not publish an in-range result after leaving the catalog', async () => {
  const late = Promise.withResolvers<ShopList>();
  const shop = jest.fn<ClientApi['shop']>().mockReturnValue(late.promise);
  const onRead = await start(shop, {
    ...initialCatalog,
    filters,
    priceBounds: range,
    query: 'oil',
  });
  act(() => root.render(null));
  expect(shop.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await act(async () => late.resolve(page(225)));
  expect(onRead).not.toHaveBeenCalled();
});

it('announces a crossed upper thumb, stops at the minimum and clears the alert on recovery', () => {
  const words = marketWords.pl;
  const changed = jest.fn<(selection: Filters) => void>();
  function Slider() {
    const [selection, setSelection] = useState<Filters>(filters);
    return h(PriceRange, {
      range,
      selection,
      locale: 'pl',
      onChange: (next) => {
        changed(next);
        setSelection(next);
      },
    });
  }
  act(() => root.render(h(Slider)));
  const upper = () => thumbs.get(words.price + ' ' + words.max)!;
  function adjust(actionName: string) {
    alert = undefined;
    act(() => upper().onAccessibilityAction({ nativeEvent: { actionName } }));
  }
  adjust('decrement');
  expect(alert).toBeDefined();
  expect(upper().accessibilityValue).toMatchObject({ min: 200, now: 200, max: 500 });
  expect(thumbs.get(words.price + ' ' + words.min)?.accessibilityValue.max).toBe(200);
  adjust('decrement');
  expect(changed).toHaveBeenCalledTimes(1);
  adjust('increment');
  expect(changed).toHaveBeenLastCalledWith({ ...filters, max: 300 });
  expect(upper().accessibilityValue.now).toBe(300);
  expect(alert).toBeUndefined();
});
