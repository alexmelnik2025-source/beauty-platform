import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ClientApi, type ShopOffer, type ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MarketCard } from '../src/screens/market/MarketCard';
import { OldPrice } from '../src/screens/market/OldPrice';
import { Sizes } from '../src/screens/market/Variants';

jest.mock('../src/screens/market/MarketProduct', () => ({ MarketProduct: () => null }));
jest.mock('../src/config', () => ({ API_URL: '' }));
jest.mock('../src/clientLocation', () => ({}));
jest.mock('../src/KeyboardSafe', () => ({}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: (choices: { web: unknown }) => choices.web },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  View: jest.fn(({ children }: { children: ReactNode }) => children),
  Text: jest.fn(() => null),
  Pressable: jest.fn(() => null),
  ActivityIndicator: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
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

const t = DICTIONARIES.ru;
const offer: ShopOffer = {
  productId: 'small',
  variantLabel: '50 ml',
  available: true,
  currency: 'PLN',
  priceGrosze: 2499,
  fulfillment: ['shipping'],
  shippingPriceGrosze: 1200,
  salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
};
const product: ShopProduct = {
  id: 'serum',
  name: 'Serum',
  brand: 'A',
  category: 'skin_care',
  fromPriceGrosze: 2499,
  photoId: null,
  ean: null,
  description: null,
  offers: [offer],
};
const controls = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
const choose = jest.fn();
const sizes = (offers: ShopOffer[], current?: ShopOffer) =>
  act(async () => root.render(h(Sizes, { offers, current, choose, soldOut: t.shop.soldOut })));

it('omits empty and whitespace-only variant lists', async () => {
  await sizes([]);
  await sizes([{ ...offer, variantLabel: '  ' }]);
  expect(controls()).toHaveLength(0);
});

it('keeps a stocked size selectable when the current seller ran out', async () => {
  const sold = {
    ...offer,
    productId: 'sold',
    available: false,
    salon: { ...offer.salon, slug: 'other' },
  };
  await sizes([offer, sold], sold);
  expect(controls()).toHaveLength(1);
  expect(controls()[0]).toMatchObject({ accessibilityLabel: '50 ml', disabled: false });
  controls()[0]!.onPress!(null!);
  expect(choose).toHaveBeenCalledWith(offer.productId);
});

it('wraps long sizes and announces selection and sold-out state at 320px and 200% text', async () => {
  const label = 'XL'.repeat(50);
  await sizes(
    [
      offer,
      { ...offer, productId: 'large', variantLabel: label, available: false },
      { ...offer, productId: 'plain', variantLabel: '' },
    ],
    offer,
  );
  expect(jest.mocked(View).mock.calls[0]![0].style).toMatchObject({ flexWrap: 'wrap' });
  expect(controls()[0]?.accessibilityState?.selected).toBe(true);
  expect(controls()[1]).toMatchObject({
    accessibilityRole: 'button',
    accessibilityLabel: label + ' · ' + t.shop.soldOut,
    accessibilityState: { disabled: true },
    disabled: true,
  });
  expect(controls()[2]?.accessibilityLabel).toBe(offer.salon.name);
});

it.each([undefined, 2300, 2499, 2499.1, Infinity])(
  'omits invalid or non-higher old price %s',
  async (compareAtPriceGrosze) => {
    await act(async () =>
      root.render(
        h(OldPrice, {
          locale: 'ru',
          offer: { ...offer, lowestPrice30dGrosze: 3000, compareAtPriceGrosze },
        }),
      ),
    );
    expect(Text).not.toHaveBeenCalled();
  },
);
it('keeps the previous price decorative and wrappable', async () => {
  await act(async () =>
    root.render(
      h(OldPrice, {
        locale: 'ru',
        offer: { ...offer, lowestPrice30dGrosze: 3000, compareAtPriceGrosze: 99999999 },
      }),
    ),
  );
  expect(jest.mocked(Text).mock.lastCall![0].children).toContain(
    'Самая низкая цена за 30 дней до снижения',
  );
  expect(jest.mocked(Text).mock.calls[0]![0]).toMatchObject({
    accessible: false,
    'aria-hidden': true,
    style: { textDecorationLine: 'line-through', overflowWrap: 'anywhere' },
  });
});

const onRefresh = jest.fn();
const openCard = () =>
  act(async () =>
    root.render(
      h(MarketCard, {
        api,
        t,
        locale: 'ru',
        id: product.id,
        soldOut: new Set<string>(),
        onRefresh,
        onBack: jest.fn(),
        initialOfferId: offer.productId,
        basket: new Map(),
        saved: false,
        onSave: jest.fn(),
        onAdd: jest.fn(),
        onDelivery: jest.fn(),
        onOpenSalon: jest.fn(),
      }),
    ),
  );
it.each(
  [[], [{ ...offer, available: undefined }], [{ ...offer, priceGrosze: undefined }]].map(
    (offers) => ({ offers }),
  ),
)('offers one retry for empty or incomplete responses $offers', async ({ offers }) => {
  const pending = Promise.withResolvers<ShopProduct>();
  const read = jest
    .spyOn(api, 'shopProduct')
    .mockResolvedValueOnce({ ...product, offers: offers as unknown as ShopOffer[] })
    .mockReturnValue(pending.promise);
  await openCard();
  expect(onRefresh).not.toHaveBeenCalledWith(product.id, expect.anything());
  expect(jest.mocked(ActivityIndicator).mock.calls[0]![0].accessibilityLabel).toBe(t.loading);
  const retry = controls().find((p) => p.accessibilityLabel === t.retry)!;
  await act(async () => {
    retry.onPress!(null!);
    retry.onPress!(null!);
  });
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => root.render(null));
  await act(async () => pending.resolve(product));
  expect(onRefresh).not.toHaveBeenCalledWith(product.id, product);
});
