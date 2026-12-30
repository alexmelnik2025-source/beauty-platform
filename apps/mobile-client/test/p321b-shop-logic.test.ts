import { expect, it } from 'vitest';
import type { ShopOffer, ShopProduct, VisitProducts } from '../src/api';
import {
  availableOffers,
  basketTotals,
  emptyMarketSelection,
  filterMarketProducts,
  fromCurrency,
  markOfferSoldOut,
  marketPrice,
  marketCategories,
  sellersLine,
} from '../src/shop';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';
import { invalidShippingFields, shippingFields, type ShippingForm } from '../src/shippingFields';

const free: ShopOffer = {
  productId: 'oil',
  priceGrosze: 0,
  currency: 'ZZZ',
  available: true,
  salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
  fulfillment: ['pickup_at_salon'],
};
const card: ShopProduct = {
  id: 'oil',
  name: 'Oil',
  category: 'beard',
  brand: null,
  photoId: null,
  ean: null,
  description: null,
  fromPriceGrosze: 0,
  offers: [free],
};

it('keeps zero and an unknown currency distinct from a missing quote', () => {
  expect(marketPrice(0, 'ZZZ', 'en')).toBe('0 ZZZ');
  expect(marketPrice(0, '?', 'en')).toBe('—');
  expect(marketPrice(NaN, 'ZZZ', 'en')).toBe('—');
  expect(marketPrice(Infinity, 'EUR', 'pl')).toBe('—');
});

it('preserves every minor unit even when conversion to a double rounds the fraction', () => {
  expect(marketPrice(Number.MAX_SAFE_INTEGER, 'ZZZ', 'en')).toBe('90,071,992,547,409.91 ZZZ');
  expect(
    marketPrice(9007199254740001, 'EUR', 'en', {
      currency: 'EUR',
      currencyPrecision: 3,
      defaultLanguage: 'en',
    }),
  ).toBe('9,007,199,254,740.001 €');
});

it('handles a missing offer list like an empty list', () => {
  const partial = { ...card };
  Reflect.deleteProperty(partial, 'offers');
  expect(availableOffers(partial)).toEqual([]);
  expect(fromCurrency(partial)).toBe('PLN');
  expect(markOfferSoldOut(partial, 'oil').offers).toEqual([]);
  expect(
    filterMarketProducts([partial], { ...emptyMarketSelection, salon: 'studio' }, null, '', 'en'),
  ).toEqual([]);
  expect(basketTotals([partial, card])).toEqual(new Map([['ZZZ', 0]]));
});

it('skips missing sellers and null offers without losing the free offer', () => {
  const partial = { ...free };
  Reflect.deleteProperty(partial, 'salon');
  const mixed = { ...card, offers: [null, partial, free] as ShopOffer[] };
  expect(sellersLine(mixed)).toEqual({ kind: 'one', salon: 'Studio' });
  expect(
    filterMarketProducts([mixed], { ...emptyMarketSelection, salon: 'studio' }, null, 'stud', 'en'),
  ).toEqual([mixed]);
  expect(markOfferSoldOut(mixed, 'oil').offers.every((o) => !o.available)).toBe(true);
});

it('does not let a missing quote turn the currency total into NaN', () => {
  const partial = { ...free };
  Reflect.deleteProperty(partial, 'priceGrosze');
  expect(
    basketTotals([
      { ...card, offers: [partial] },
      card,
      { ...card, offers: [{ ...free, priceGrosze: 2147483647 }] },
    ]),
  ).toEqual(new Map([['ZZZ', 2147483647]]));
});

it('moves only complete reservations once and tolerates a missing list', () => {
  const row = { id: 'one', productId: 'oil', status: 'reserved', quantity: 2 };
  const rows = [
    null,
    { ...row, quantity: 1.5 },
    { ...row, productId: null },
    row,
    row,
  ] as VisitProducts['reservations'];
  expect(productIdsForBooking(moveRows(rows))).toEqual(['oil', 'oil']);
  expect(moveRows({} as VisitProducts['reservations'])).toEqual([]);
});

const address = {
  name: 'Anna',
  phone: '600100200',
  email: 'a@example.org',
  street: 'Polna 1',
  postalCode: '00-001',
  city: 'Warszawa',
  code: '000000',
};
it('checks trimmed address limits and keeps leading zeros in the guest code', () => {
  expect(invalidShippingFields({ ...address, street: ' ' + 'a'.repeat(200) }, true)).toEqual([]);
  expect(
    invalidShippingFields({ ...address, street: 'a'.repeat(201), city: ' ', code: '00000' }, true),
  ).toEqual(['street', 'city', 'code']);
});
it('reports missing prefill fields in form order and only requires a guest code on confirmation', () => {
  expect(invalidShippingFields({} as ShippingForm, true)).toEqual(shippingFields);
  const partial = { ...address };
  Reflect.deleteProperty(partial, 'email');
  expect(invalidShippingFields({ ...partial, code: '' }, false)).toEqual(['email']);
});

it('ignores null catalog rows without hiding valid products', () => {
  const items = [null, card] as ShopProduct[];
  expect(filterMarketProducts(items, emptyMarketSelection, null, '', 'en')).toEqual([card]);
  expect(marketCategories(items)).toEqual(['beard']);
  expect(basketTotals(items)).toEqual(new Map([['ZZZ', 0]]));
});
