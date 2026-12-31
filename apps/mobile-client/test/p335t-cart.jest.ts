import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClientApi, type MarketBasket } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { CartPickup } from '../src/screens/CartPickup';
import type { SharedBasketView } from '../src/screens/market/useSharedBasket';
import { cartText } from '../src/shop';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
}));
jest.mock('expo-secure-store', () => ({}));

const part = {
  salon: {
    slug: 'studio',
    name: 'Studio',
    city: 'Warszawa',
    postalCode: '00-001',
    addressLine: 'Prosta 1',
  },
  pickup: { at: '2027-01-01T00:00:00+01:00', timezone: 'Europe/Warsaw', lapsed: false },
  items: [
    {
      marketOfferId: 'oil',
      catalogProductId: null,
      name: 'Oil',
      brand: null,
      photoId: null,
      variantLabel: null,
      seller: 'Studio',
      quantity: 1,
      priceGrosze: 100,
      totalGrosze: 100,
      previousPriceGrosze: null,
    },
  ],
  subtotalGrosze: 100,
};
const basket: MarketBasket = {
  revision: 1,
  country: 'PL',
  currency: 'PLN',
  parts: [part],
  unavailable: [],
  totalGrosze: 100,
  calculation: { version: 'v1', expiresAt: '2027-01-01T00:00:00Z', confirmed: true },
};
function render(snapshot: MarketBasket) {
  return renderToStaticMarkup(
    createElement(CartPickup, {
      api: new ClientApi('', { get: async () => null, set: async () => {} }),
      items: [],
      basket: new Map(),
      signedIn: true,
      locale: 'pl',
      t: DICTIONARIES.pl,
      shared: {
        basket: snapshot,
        busy: false,
        merging: false,
        ordering: false,
        unsupported: false,
        skipped: [],
        actions: { load: jest.fn() } as unknown as SharedBasketView['actions'],
      },
      onChange: jest.fn(),
      onOpen: jest.fn(),
      onClose: jest.fn(),
      onSoldOut: jest.fn(),
    }),
  );
}
it('labels the salon, midnight, close and order actions at 320px with double text size', () => {
  const html = render(basket);
  expect(html).toContain('aria-label="' + basketParts.pl.pickup + ', ');
  expect(html).toContain('00:00, Studio"');
  expect(html).toContain('aria-label="' + cartText.pl.close + '"');
  expect(html).toContain('aria-label="' + basketParts.pl.order + '"');
});
it.each([
  { ...basket, calculation: null },
  { ...basket, parts: [{ ...part, pickup: undefined }] },
  { ...basket, parts: [{ ...part, items: [] }] },
])('offers retry instead of ordering an incomplete basket %#', (snapshot) => {
  const html = render(snapshot as MarketBasket);
  expect(html).toContain(DICTIONARIES.pl.retry);
  expect(html).not.toContain('aria-label="' + basketParts.pl.order + '"');
});
