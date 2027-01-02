import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text } from 'react-native';
import type { ClientApi, ShopOffer, ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { cosmeticWords } from '../src/locales/cosmeticLabel';
import { MarketProduct } from '../src/screens/market/MarketProduct';

jest.mock('../src/config', () => ({ API_URL: '' }));
jest.mock('../src/clientLocation', () => ({}));
jest.mock('../src/KeyboardSafe', () => ({}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('react-native', () => {
  const box = ({ children }: { children: ReactNode }) => children;
  return {
    ...jest.requireActual<object>('react-native-web'),
    useColorScheme: () => 'light',
    View: box,
    ScrollView: box,
    Text: jest.fn(() => null),
    Pressable: jest.fn(box),
  };
});

const label: NonNullable<ShopOffer['cosmeticLabel']> = {
  inci: 'Aqua, Glycerin',
  warnings: 'Unikać oczu',
  instructions: 'Spłukać',
  manufacturer: 'Lab A',
  responsiblePersonEU: 'Firma B',
  per100: { priceGrosze: 8571, unit: 'g' },
};
const offer: ShopOffer = {
  productId: 'small',
  variantLabel: '35 g',
  available: true,
  currency: 'PLN',
  priceGrosze: 3000,
  salon: { name: 'Studio', slug: 'studio', city: 'Test', addressLine: 'Test 1' },
  fulfillment: ['pickup_at_salon'],
  cosmeticLabel: label,
};
const other: ShopOffer = {
  ...offer,
  productId: 'large',
  variantLabel: '100 ml',
  cosmeticLabel: undefined,
  salon: { ...offer.salon, slug: 'other' },
};
const product: ShopProduct = {
  id: 'cream',
  name: 'Krem',
  category: 'skin_care',
  fromPriceGrosze: 3000,
  photoId: null,
  ean: null,
  brand: null,
  description: null,
  offers: [offer, other],
};
const visit = (id: string, days: number, status = 'confirmed', slug = 'studio') => ({
  id,
  status,
  salon: { slug },
  timezone: 'Europe/Warsaw',
  start: new Date(Date.now() + days * 86400000).toISOString(),
});
const appointments = jest.fn(async () => ({
  items: [
    visit('later', 3),
    visit('past', -1),
    visit('cancelled', 1, 'cancelled'),
    visit('elsewhere', 1, 'confirmed', 'third'),
    visit('nearest', 2),
  ],
}));
const reserveProduct = jest.fn(async () => ({
  reservations: [{ productId: 'small', status: 'reserved' }],
}));
const api = { sessionId: 1, appointments, reserveProduct } as unknown as ClientApi;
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
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const render = (signedIn = true, offers = product.offers) =>
  act(async () => {
    root.render(
      h(MarketProduct, {
        product: { ...product, offers },
        initialOfferId: 'small',
        basket: new Map(),
        saved: false,
        api,
        signedIn,
        t: DICTIONARIES.pl,
        locale: 'pl',
        onBack: jest.fn(),
        onOpenSalon: jest.fn(),
        onSave: jest.fn(),
        onDelivery: jest.fn(),
        onAdd: jest.fn(),
      }),
    );
  });
const control = (prefix: string) =>
  jest
    .mocked(Pressable)
    .mock.calls.map(([p]) => p)
    .findLast((p) => p.accessibilityLabel?.startsWith(prefix));
const text = () =>
  jest
    .mocked(Text)
    .mock.calls.flatMap(([p]) => p.children)
    .join('');
const pickup = 'Odbiorę przy wizycie';

it('shows accessible collapsed label sections and the unit price only for the chosen variant', async () => {
  await render(false);
  for (const word of Object.values(cosmeticWords.pl))
    expect(control(word)?.accessibilityState?.expanded).toBe(false);
  expect(text()).toContain('85,71');
  expect(text()).toContain('/ 100 g');
  await act(async () => control('Skład')!.onPress!(null!));
  expect(control('Skład')?.accessibilityState?.expanded).toBe(true);
  expect(text()).toContain(label.inci);
  const larger = control('100 ml')!;
  jest.clearAllMocks();
  await act(async () => larger.onPress!(null!));
  expect(control('Skład')).toBeUndefined();
  expect(text()).not.toContain('/ 100');
  expect(text()).not.toContain(label.inci);
});

it('does not request visits for guests, sold out products or courier-only offers', async () => {
  await render(false);
  await render(true, [{ ...offer, available: false }]);
  await render(true, [{ ...offer, fulfillment: ['shipping'] }]);
  expect(appointments).not.toHaveBeenCalled();
  expect(control(pickup)).toBeUndefined();
});

it('uses only the nearest confirmed visit here and prevents a double tap', async () => {
  await render();
  expect(appointments).toHaveBeenCalledWith('upcoming');
  const reserve = control(pickup)!;
  await act(async () => {
    reserve.onPress!(null!);
    reserve.onPress!(null!);
  });
  expect(reserveProduct).toHaveBeenCalledTimes(1);
  expect(reserveProduct).toHaveBeenCalledWith('nearest', 'small', 1, { ifAbsent: true });
  expect(text()).toContain('Odłożone na wizytę');
  const larger = control('100 ml')!;
  jest.clearAllMocks();
  await act(async () => larger.onPress!(null!));
  expect(control(pickup)).toBeUndefined();
  expect(text()).not.toContain('Odłożone na wizytę');
});
