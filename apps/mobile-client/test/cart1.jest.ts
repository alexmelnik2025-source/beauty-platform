import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CartPickup } from '../src/screens/CartPickup';
import { ClientApi, type ShopProduct } from '../src/api';
import { LOCALES, DICTIONARIES } from '../src/i18n';
import { basketCount, cartText, sellerOrder, setQuantity } from '../src/shop';
import { basketParts } from '../src/locales/basketParts';

function product(id: string, priceGrosze: number, shipping = true): ShopProduct {
  return {
    id,
    name: id,
    brand: null,
    category: 'hair_care',
    photoId: null,
    description: null,
    ean: null,
    fromPriceGrosze: priceGrosze,
    offers: [
      {
        productId: id,
        priceGrosze,
        currency: 'PLN',
        available: true,
        salon: { slug: 'studio', name: 'Studio', city: 'Warszawa', addressLine: 'Prosta 1' },
        shippingPriceGrosze: 1500,
        freeShippingFromGrosze: 10000,
        fulfillment: shipping ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
      },
    ],
  };
}

it('prices a single shipment per seller, including quantities and the exact free threshold', () => {
  const rows = [product('small', 3000), product('oil', 4000)];
  const basket = new Map([
    ['small', 1],
    ['oil', 1],
    ['other-seller', 2],
  ]);
  expect(sellerOrder(rows, basket)).toMatchObject({ courier: true, subtotal: 7000, fee: 1500 });
  const next = setQuantity(basket, 'small', 2);
  expect(basketCount(next)).toBe(5);
  expect(sellerOrder(rows, next)).toMatchObject({
    courier: true,
    subtotal: 10000,
    fee: 0,
    items: [
      { productId: 'small', quantity: 2 },
      { productId: 'oil', quantity: 1 },
    ],
  });
  expect(basket.get('small')).toBe(1);
});

it('preserves quantity on a variant change and excludes courier for mixed fulfillment', () => {
  const basket = new Map([
    ['small', 2],
    ['oil', 1],
  ]);
  const next = setQuantity(basket, 'small', 2, 'large');
  expect(next.has('small')).toBe(false);
  expect(sellerOrder([product('large', 2000, false), product('oil', 4000)], next)).toMatchObject({
    courier: false,
    subtotal: 8000,
    items: [
      { productId: 'large', quantity: 2 },
      { productId: 'oil', quantity: 1 },
    ],
  });
  expect(basketCount(setQuantity(next, 'large', 0))).toBe(1);
  expect(setQuantity(next, 'large', 1000).get('large')).toBe(999);
});

it.each(LOCALES)('uses the same pickup label on product and basket in %s', (locale) => {
  expect(cartText[locale].pickup).toBe(DICTIONARIES[locale].shipping.pickup);
});

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('expo-secure-store', () => ({}));

it.each([true, false])(
  'renders only point pickup or courier without bare text (shipping %s)',
  (shipping) => {
    const t = DICTIONARIES.pl;
    const errors = jest.spyOn(globalThis.console, 'error');
    try {
      const html = renderToStaticMarkup(
        createElement(CartPickup, {
          api: new ClientApi('', { get: async () => null, set: async () => {} }),
          items: [product('oil', 5000, shipping)],
          basket: new Map([['oil', 2]]),
          signedIn: false,
          locale: 'pl',
          t,
          initialCourier: 'studio',
          onChange: jest.fn(),
          onClose: jest.fn(),
          onSoldOut: jest.fn(),
          onOpen: jest.fn(),
        }),
      );
      // Pickup is named only next to the other way to receive the order.
      expect(html.includes(cartText.pl.pickup)).toBe(shipping);
      expect(html.includes('Kurier')).toBe(shipping);
      expect(html).toContain(basketParts.pl.when);
      expect(html.includes(t.shipping.street)).toBe(shipping);
      expect(html).toContain('100 zł');
      expect(html).not.toContain(t.shop.bookAndPickUp);
      expect(errors.mock.calls.flat().join(' ')).not.toMatch(
        /Unexpected text node|Text strings must be rendered/,
      );
    } finally {
      errors.mockRestore();
    }
  },
);

it('uses Market references at checkout and salon product IDs when matching receipts', () => {
  const item = product('salon-product', 3000);
  item.offers[0]!.marketOfferId = 'market-offer';
  const order = sellerOrder([item], new Map([[item.id, 2]]));
  expect(order.checkoutItems).toEqual([{ productId: 'market-offer', quantity: 2 }]);
  expect(order.items).toEqual([{ productId: 'salon-product', quantity: 2 }]);
});
