import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { View } from 'react-native';
import type { ClientApi, ShopOffer, ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { cartText, marketText } from '../src/shop';
import { Address, MarketProduct } from '../src/screens/market/MarketProduct';
import { ProductCard } from '../src/screens/market/ProductCard';
import { marketWords } from '../src/screens/marketWords';

type Control = { accessibilityLabel?: string; onPress: () => void; children: ReactNode };
const controls = new Map<string, () => void>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Pressable: (props: Control) => {
    if (props.accessibilityLabel) controls.set(props.accessibilityLabel, props.onPress);
    return props.children;
  },
}));
jest.mock('../src/config', () => ({ API_URL: 'https://example.test' }));
jest.mock('../src/clientLocation', () => ({}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
afterEach(() => {
  controls.clear();
  jest.restoreAllMocks();
});

const t = DICTIONARIES.ru;
const words = marketWords.ru;
const offer: ShopOffer = {
  productId: 'serum',
  available: true,
  currency: 'PLN',
  priceGrosze: 2500,
  fulfillment: ['pickup_at_salon'],
  salon: { name: 'Studio', slug: 'studio', addressLine: 'Polna 2', city: 'Warszawa' },
};
const product: ShopProduct = {
  id: 'serum',
  name: 'Serum '.repeat(16).trim(),
  brand: null,
  category: 'other',
  description: null,
  ean: null,
  photoId: null,
  fromPriceGrosze: 2500,
  offers: [offer],
};
const common = { t, locale: 'ru' as const, saved: false, onSave: jest.fn() };
const addLabel = marketText.ru.add + ': ' + product.name + ', Studio';

function tile(offers: ShopOffer[], basket: string[] = []) {
  const onToggle = jest.fn();
  const html = render(
    h(ProductCard, {
      ...common,
      product: { ...product, offers },
      expanded: true,
      basket,
      onToggle,
      onOpen: jest.fn(),
    }),
  );
  return { html, onToggle };
}
function detail(offers: ShopOffer[]) {
  const onAdd = jest.fn();
  const html = render(
    h(
      View,
      { style: { width: 320 } },
      h(MarketProduct, {
        ...common,
        product: { ...product, offers },
        initialOfferId: offer.productId,
        api: {} as ClientApi,
        basket: new Map(),
        onAdd,
        onBack: jest.fn(),
        onOpenSalon: jest.fn(),
        onDelivery: jest.fn(),
      }),
    ),
  );
  return { html, onAdd };
}

it.each(
  [
    [],
    null,
    {},
    [{ ...offer, priceGrosze: undefined }],
    [{ ...offer, available: undefined }],
    [{ ...offer, available: false }],
    [{ ...offer, available: 'false' }],
  ].map((offers) => ({ offers: offers as ShopOffer[] })),
)('does not offer a purchase without a price or confirmed stock (%#)', ({ offers }) => {
  expect(tile(offers).html).toContain(t.shop.soldOut);
  expect(controls.has(addLabel)).toBe(false);
  expect(detail(offers).html).toContain(t.shop.soldOut);
  expect(controls.has(cartText.ru.pickup)).toBe(false);
  expect([...controls.keys()].some((label) => label.startsWith(words.add + ' · '))).toBe(false);
});

it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'skips invalid price %s and adds only the valid alternative',
  (priceGrosze) => {
    const valid = { ...offer, productId: 'other', priceGrosze: 0 };
    const { onAdd } = detail([{ ...offer, priceGrosze }, valid]);
    controls.get(cartText.ru.pickup)!();
    expect(onAdd).toHaveBeenCalledWith(valid);
  },
);

it('ignores a second quick add on the catalog tile and accepts a later retry', () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
  const { onToggle } = tile([offer]);
  const press = controls.get(addLabel)!;
  press();
  clock.mockReturnValue(1100);
  press();
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onToggle).toHaveBeenCalledWith(offer.productId);
  clock.mockReturnValue(1400);
  press();
  expect(onToggle).toHaveBeenCalledTimes(2);
});

it('still allows removal when an item already in the basket sells out', () => {
  const { onToggle } = tile([{ ...offer, available: false }], [offer.productId]);
  controls.get(marketText.ru.remove + ': ' + product.name + ', Studio')!();
  expect(onToggle).toHaveBeenCalledWith(offer.productId);
});

it('keeps the full name and both add actions usable without a photo at narrow width and large text', () => {
  expect(tile([offer]).html).not.toContain('/v1/public/photos/');
  expect(
    [...controls.keys()].some(
      (label) => label.startsWith(product.name + ', ') && label.includes('Studio'),
    ),
  ).toBe(true);
  controls.clear();
  const { html, onAdd } = detail([offer]);
  expect(html).toContain(product.name);
  expect(html).not.toContain('/v1/public/photos/');
  expect(html).toContain('flex-wrap:wrap');
  expect(controls.has(words.save + ': ' + product.name)).toBe(true);
  expect(controls.has(t.shop.backToShop)).toBe(true);
  const footer = [...controls].find(([label]) => label.startsWith(words.add + ' · '))!;
  footer[1]();
  controls.get(cartText.ru.pickup)!();
  expect(onAdd).toHaveBeenCalledTimes(1);
});

it('retries a failed address on reopening and ignores a late answer after leaving', async () => {
  const late = Promise.withResolvers<{ addressLine: string }>();
  const salon = jest
    .fn<() => Promise<{ addressLine: string }>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ addressLine: 'Polna 3' });
  const api = { salon } as unknown as ClientApi;
  const update = jest.fn();
  function mount() {
    let cleanup: ReturnType<React.EffectCallback>;
    jest.spyOn(React, 'useState').mockReturnValueOnce(['', update]);
    jest.spyOn(React, 'useEffect').mockImplementationOnce((effect) => {
      cleanup = effect();
    });
    render(
      h(Address, {
        api,
        locale: 'ru',
        offer: { ...offer, salon: { ...offer.salon, addressLine: '' } },
      }),
    );
    update.mockClear();
    return () => cleanup?.();
  }
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const leave = mount();
  await settle();
  expect(update).not.toHaveBeenCalled();
  leave();
  mount()();
  await settle();
  const close = mount();
  await settle();
  late.resolve({ addressLine: 'Old' });
  await settle();
  expect(update.mock.calls).toEqual([['Polna 3']]);
  close();
});
