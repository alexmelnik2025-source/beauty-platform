import { expect, it } from 'vitest';
import type { ShopOffer, ShopProduct } from '../src/api';
import {
  availableOffers,
  basketCount,
  basketTotals,
  markOfferSoldOut,
  marketPrice,
  sellerOrder,
  sellersLine,
  setQuantity,
} from '../src/shop';

function product(id: string, priceGrosze: number): ShopProduct {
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
        salon: { slug: 'studio', name: 'Studio', city: 'Warszawa', addressLine: '' },
        fulfillment: ['shipping'],
        shippingPriceGrosze: 1500,
        freeShippingFromGrosze: 100_000,
      },
    ],
  };
}

it('skips empty rows and unlabelled amounts without assigning them to the next currency', () => {
  const oil = product('oil', 500);
  const partial = { ...oil, offers: [{ ...oil.offers[0]!, currency: '' }] };
  const rows = [{ ...oil, offers: [] }, partial];
  expect(basketTotals(rows)).toEqual(new Map());
  expect(basketTotals([...rows, product('balm', 250)])).toEqual(new Map([['PLN', 250]]));
});

it('keeps the last quoted price after repeated rejection alongside an unpriced sold-out size', () => {
  const oil = product('oil', 1299);
  const other = { productId: 'mini', available: false } as ShopOffer;
  const sold = markOfferSoldOut({ ...oil, offers: [other, ...oil.offers] }, 'oil');
  expect(availableOffers(sold)).toEqual([]);
  expect(sellersLine(sold)).toBeNull();
  expect(sold.fromPriceGrosze).toBe(1299);
  expect(sold.offers.map((offer) => offer.productId)).toEqual(['oil', 'mini']);
  expect(markOfferSoldOut(sold, 'oil')).toEqual(sold);
});

it.each([
  [1999.49, '19,99 zł'],
  [1999.5, '20,00 zł'],
  [2000.5, '20,01 zł'],
] as const)('rounds %s fractional grosze at the half-grosz boundary', (amount, expected) => {
  expect(marketPrice(amount, 'PLN', 'pl')).toBe(expected);
});

it('caps each line independently before counting units and checking free shipping', () => {
  const rows = [product('oil', 99), product('balm', 1)];
  const first = setQuantity(new Map(), 'oil', Number.MAX_SAFE_INTEGER);
  const basket = setQuantity(first, 'balm', 1_000_000);
  expect(basketCount(basket)).toBe(1998);
  expect(sellerOrder(rows, basket)).toMatchObject({
    checkoutItems: [
      { productId: 'oil', quantity: 999 },
      { productId: 'balm', quantity: 999 },
    ],
    subtotal: 99_900,
    fee: 1500,
  });
});
