import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ClientApi, ShopOffer, ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { cartText } from '../src/shop';
import { Address, MarketProduct } from '../src/screens/market/MarketProduct';
import { marketWords } from '../src/screens/marketWords';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
};
const controls = new Map<string, Control>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Pressable: (props: Control) => {
    if (props.accessibilityLabel) controls.set(props.accessibilityLabel, props);
    return props.children;
  },
}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('../src/clientLocation', () => ({}));
jest.mock('../src/config', () => ({ API_URL: 'https://example.test' }));
afterEach(() => {
  controls.clear();
  jest.restoreAllMocks();
});

const offer: ShopOffer = {
  productId: 'a',
  variantLabel: '50 ml',
  available: true,
  fulfillment: ['pickup_at_salon'],
  currency: 'PLN',
  priceGrosze: 2500,
  salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
};
const name = 'Serum'.repeat(30);
const t = DICTIONARIES.ru;
const words = marketWords.ru;
function card(offers: ShopOffer[], onAdd = jest.fn()) {
  const product: ShopProduct = {
    id: 'serum',
    name,
    brand: null,
    category: 'skin_care',
    fromPriceGrosze: 2500,
    photoId: null,
    ean: null,
    description: null,
    offers,
  };
  return renderToStaticMarkup(
    h(MarketProduct, {
      product,
      api: {} as ClientApi,
      t,
      locale: 'ru',
      basket: new Map(),
      saved: false,
      initialOfferId: 'a',
      onAdd,
      onDelivery: jest.fn(),
      onOpenSalon: jest.fn(),
      onSave: jest.fn(),
      onBack: jest.fn(),
    }),
  );
}

it('keeps the only size selected and disabled when every salon is sold out', () => {
  const sold = { ...offer, available: false };
  const html = card([
    sold,
    { ...sold, productId: 'b', salon: { ...offer.salon, name: 'B', slug: 'b' } },
  ]);
  expect(html).toContain(t.shop.soldOut);
  expect(controls.get('50 ml · ' + t.shop.soldOut)).toMatchObject({
    disabled: true,
    accessibilityState: { selected: true },
  });
  expect(controls.has(cartText.ru.pickup)).toBe(false);
  expect([...controls.keys()].some((label) => label.startsWith(words.add))).toBe(false);
});

it('keeps the same size available when another salon still has stock', () => {
  const other = { ...offer, productId: 'b', salon: { ...offer.salon, name: 'B', slug: 'b' } };
  const add = jest.fn();
  card([{ ...offer, available: false }, other], add);
  expect(controls.get('50 ml')).toMatchObject({
    disabled: false,
    accessibilityState: { selected: true },
  });
  controls.get(cartText.ru.pickup)!.onPress();
  expect(add).toHaveBeenCalledWith(other);
});

it('shows the empty state without offering pickup', () => {
  expect(card([])).toContain(t.shop.soldOut);
  expect(controls.has(cartText.ru.pickup)).toBe(false);
});

it('skips an incomplete offer without losing a valid alternative', () => {
  const other = { ...offer, productId: 'b' };
  const add = jest.fn();
  card([{ ...offer, salon: undefined } as unknown as ShopOffer, other], add);
  controls.get(cartText.ru.pickup)!.onPress();
  expect(add).toHaveBeenCalledWith(other);
});

it('retains the full title and accessible names at large text size', () => {
  const label = 'Extra'.repeat(25);
  const html = card([{ ...offer, variantLabel: label }]);
  expect(html).toContain(name);
  expect(controls.has(words.save + ': ' + name)).toBe(true);
  expect(controls.get(label)?.accessibilityState?.selected).toBe(true);
  expect(controls.has(t.shop.backToShop)).toBe(true);
});

it('opens pickup only once for two immediate presses on the two add buttons', () => {
  const add = jest.fn();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
  card([offer], add);
  controls.get(cartText.ru.pickup)!.onPress();
  const footer = [...controls].find(([label]) => label.startsWith(words.add + ' · '));
  footer![1].onPress();
  expect(add).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith(offer);
  clock.mockReturnValue(2000);
  footer![1].onPress();
  expect(add).toHaveBeenCalledTimes(2);
});

it('cancels the address read and ignores its result after leaving', async () => {
  let finish!: (value: { addressLine: string }) => void;
  const response = new Promise<{ addressLine: string }>((resolve) => {
    finish = resolve;
  });
  const salon = jest.fn((_slug: string, _options: { signal: AbortSignal }) => response);
  const update = jest.fn();
  let cleanup: ReturnType<React.EffectCallback>;
  jest.spyOn(React, 'useState').mockReturnValueOnce(['', update]);
  jest.spyOn(React, 'useEffect').mockImplementationOnce((effect) => {
    cleanup = effect();
  });
  renderToStaticMarkup(
    h(Address, {
      api: { salon } as unknown as ClientApi,
      locale: 'ru',
      offer: { ...offer, salon: { ...offer.salon, addressLine: '' } },
    }),
  );
  update.mockClear();
  cleanup!();
  await Promise.resolve();
  expect(salon.mock.calls[0]![1].signal.aborted).toBe(true);
  finish({ addressLine: 'Late' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(update).not.toHaveBeenCalled();
});
