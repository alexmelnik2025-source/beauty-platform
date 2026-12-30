import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { ClientApi, ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductCard, ProductPhoto } from '../src/screens/market/ProductCard';
import { MarketCard } from '../src/screens/market/MarketCard';

jest.mock('../src/config', () => ({ API_URL: '' }));
jest.mock('../src/screens/market/MarketProduct', () => ({ MarketProduct: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Button: () => null,
  ErrorText: () => null,
  Pressable: ({
    children,
    accessibilityLabel,
  }: {
    children: ReactNode;
    accessibilityLabel: string;
  }) => h('button', { 'aria-label': accessibilityLabel }, children),
}));
jest.mock('react-native', () => ({
  StyleSheet: { create: (s: object) => s },
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
  Image: () => h('img'),
}));
afterEach(() => {
  jest.restoreAllMocks();
});
const t = DICTIONARIES.pl;
const product = {
  id: 'balm',
  name: 'Balm',
  category: 'other',
  photoId: null,
  offers: [],
} as unknown as ShopProduct;
const incomplete = { productId: 'broken', available: true, priceGrosze: 100, currency: 'PLN' };
it('does not request a whitespace-only photo id', () => {
  expect(ProductPhoto({ id: '   ' }).props.accessible).toBe(false);
  expect(ProductPhoto({ id: '   ' }).props.source).toBeUndefined();
});
it.each([[], undefined, [incomplete], [null]].map((offers) => ({ offers })))(
  'keeps an unavailable card readable without a purchase action (%#)',
  ({ offers }) => {
    const html = render(
      h(ProductCard, {
        product: { ...product, offers } as ShopProduct,
        t,
        locale: 'pl',
        basket: [],
        saved: false,
        onSave: jest.fn(),
        onOpen: jest.fn(),
        onToggle: jest.fn(),
      }),
    );
    expect(html).toContain('aria-label="Balm, ' + t.shop.soldOut + '"');
    expect(html.match(/<button/g)).toHaveLength(2);
  },
);

function startCard() {
  const response = Promise.withResolvers<ShopProduct>();
  const onRefresh = jest.fn();
  const api = { shopProduct: () => response.promise } as unknown as ClientApi;
  let effect!: React.EffectCallback;
  jest.spyOn(React, 'useEffectEvent').mockImplementationOnce((fn) => fn);
  jest.spyOn(React, 'useEffect').mockImplementationOnce((fn) => {
    effect = fn;
  });
  render(
    h(MarketCard, {
      api,
      t,
      locale: 'pl',
      id: product.id,
      soldOut: new Set<string>(),
      onRefresh,
      onBack: jest.fn(),
      initialOfferId: '',
      basket: new Map(),
      saved: false,
      onSave: jest.fn(),
      onAdd: jest.fn(),
      onDelivery: jest.fn(),
      onOpenSalon: jest.fn(),
    }),
  );
  const cleanup = effect();
  return {
    onRefresh,
    cleanup,
    async finish(offers: unknown[]) {
      response.resolve({ ...product, offers } as ShopProduct);
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}
it('does not publish an offer without a seller to the product screen or catalog', async () => {
  const card = startCard();
  await card.finish([incomplete]);
  expect(card.onRefresh).not.toHaveBeenCalled();
  card.cleanup?.();
});
it('ignores a late empty response after leaving the screen', async () => {
  const card = startCard();
  card.cleanup?.();
  await card.finish([]);
  expect(card.onRefresh).not.toHaveBeenCalled();
});
