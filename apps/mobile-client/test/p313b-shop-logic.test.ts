import { expect, it } from 'vitest';
import type { ShopOffer, ShopProduct } from '../src/api';
import { fromCurrency, markOfferSoldOut, salonCards } from '../src/shop';

const small = {
  id: 'small',
  name: 'Clay · 50 ml',
  variantLabel: '50 ml',
  catalogProductId: 'clay',
  brand: null,
  category: 'styling' as const,
  description: null,
  photoId: null,
  available: true,
  priceGrosze: 100,
};
const large = {
  ...small,
  id: 'large',
  name: 'Clay · 100 ml',
  variantLabel: '100 ml',
  priceGrosze: 200,
};

it('prefers confirmed stock over a cheaper size with missing availability', () => {
  const incomplete = { ...small };
  Reflect.deleteProperty(incomplete, 'available');
  expect(salonCards([incomplete, large])).toEqual([large]);
});

it('prefers a quoted price, including zero, over a missing quote', () => {
  const incomplete = { ...small };
  Reflect.deleteProperty(incomplete, 'priceGrosze');
  const free = { ...large, priceGrosze: 0 };
  expect(salonCards([incomplete, free])).toEqual([free]);
});

function offer(productId: string, priceGrosze: number, currency: string): ShopOffer {
  return {
    productId,
    priceGrosze,
    currency,
    available: true,
    fulfillment: ['pickup_at_salon'],
    salon: { name: productId, slug: productId, city: '', addressLine: '' },
  };
}

it('keeps the starting price and currency on the same available offer after a rejected pickup', () => {
  const unknown = offer('unknown', 100, 'EUR');
  Reflect.deleteProperty(unknown, 'available');
  const remaining = offer('remaining', 500, 'PLN');
  const card: ShopProduct = {
    ...small,
    ean: null,
    fromPriceGrosze: 50,
    offers: [offer('sold', 50, 'EUR'), unknown, remaining],
  };
  const updated = markOfferSoldOut(card, 'sold');
  expect([updated.fromPriceGrosze, fromCurrency(updated)]).toEqual([500, 'PLN']);
  expect(updated.offers[0]).toBe(remaining);
});
