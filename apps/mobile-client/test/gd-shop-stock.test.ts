import { expect, it } from 'vitest';
import type { ShopOffer, ShopProduct } from '../src/api';
import { fromCurrency, markOfferSoldOut, sellersLine } from '../src/shop';

function offer(
  productId: string,
  priceGrosze: number,
  currency: string,
  available = true,
): ShopOffer {
  return {
    productId,
    priceGrosze,
    currency,
    available,
    fulfillment: ['pickup_at_salon'],
    salon: { name: productId, slug: productId, city: 'Warszawa', addressLine: '' },
  };
}

it('keeps the starting price and currency together as offers run out', () => {
  const product: ShopProduct = {
    id: 'cream',
    name: 'Cream',
    photoId: null,
    brand: null,
    ean: null,
    description: null,
    category: 'skin_care',
    fromPriceGrosze: 2000,
    offers: [
      offer('first', 2000, 'EUR'),
      offer('second', 8500, 'PLN'),
      offer('third', 1000, 'USD', false),
    ],
  };
  const last = markOfferSoldOut(product, 'first');
  expect(sellersLine(last)).toEqual({ kind: 'one', salon: 'second' });
  expect([last.fromPriceGrosze, fromCurrency(last)]).toEqual([8500, 'PLN']);
  const empty = markOfferSoldOut(last, 'second');
  expect(sellersLine(empty)).toBeNull();
  expect([empty.fromPriceGrosze, fromCurrency(empty)]).toEqual([1000, 'USD']);
  expect(product.offers[0]?.available).toBe(true);
});
