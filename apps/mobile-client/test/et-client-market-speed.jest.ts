import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ShopProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { salonStock } from '../src/screens/market/marketStock';
import { initialCatalog, MarketCatalog } from '../src/screens/market/MarketCatalog';
import { ProductCard } from '../src/screens/market/ProductCard';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320 }),
  View: ({ children }: { children: ReactNode }) => children,
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: ShopProduct[];
    renderItem: (row: { item: ShopProduct }) => ReactNode;
    keyExtractor: (item: ShopProduct) => string;
  }) =>
    data.map((item) => createElement(Fragment, { key: keyExtractor(item) }, renderItem({ item }))),
}));
jest.mock('../src/ui', () => ({ colors: {} }));
jest.mock('../src/screens/MarketAddress', () => ({}));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductCard: jest.fn(() => null) }));

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('reads each salon once and only renders changed cards in the grid and saved list', async () => {
  const requests: string[] = [];
  const products = Array.from({ length: 40 }, (_, i) => ({
    id: String(i),
    name: 'Oil ' + i,
    category: 'hair_care',
    available: true,
    priceGrosze: 2500,
  }));
  const api = new ClientApi('', { get: async () => null, set: async () => {} }, async (url) => {
    requests.push(url);
    return Response.json({ currency: 'PLN', fulfillment: ['pickup_at_salon'], products });
  });
  const salon = { slug: 'studio', name: 'Studio' };
  const items = await salonStock(
    api,
    [salon, salon],
    false,
    new AbortController().signal,
    undefined,
    jest.fn(),
  );
  expect(requests).toEqual(['/v1/public/locations/studio/products']);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const basket = new Map([['5', 1]]);
  const cards = jest.mocked(ProductCard);
  const render = async (saved: string[], savedOnly = false, cart = new Map<string, number>()) => {
    cards.mockClear();
    await act(async () =>
      root.render(
        createElement(MarketCatalog, {
          items,
          state: { ...initialCatalog, all: true, savedOnly },
          saved,
          basket: cart,
          t: pl,
          locale: 'pl',
          busy: false,
          failure: null,
          onChange: jest.fn(),
          onOpen: jest.fn(),
          onBack: jest.fn(),
          onSave: jest.fn(),
          onToggle: jest.fn(),
          onCart: jest.fn(),
          onRetry: jest.fn(),
        }),
      ),
    );
    return cards.mock.calls.map(([props]) => props.product.id);
  };
  try {
    expect(await render([])).toHaveLength(40);
    expect(await render(['3'])).toEqual(['3']);
    expect(await render(['3'], false, basket)).toEqual(['5']);
    const ids = items.map((item) => item.id);
    await render(ids, true);
    expect(await render(ids.slice(0, -1), true)).toEqual([]);
    expect(requests).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});
