import { expect, it } from '@jest/globals';
import { basketTotals, salonCards, salonShopProduct, sizeName } from '../src/shop';
import { groupProducts } from '../src/screens/market/catalog';

it('groups variants, skips empty stock and keeps size-specific fulfillment, prices and IDs', () => {
  const row = {
    catalogProductId: 'clay',
    brand: null,
    category: 'styling' as const,
    description: null,
    photoId: null,
    compareAtPriceGrosze: 14000,
    lowestPrice30dGrosze: 13000,
  };
  const products = [
    {
      ...row,
      id: 'small',
      variantLabel: '50 ml',
      available: false,
      name: 'Clay · 50 ml',
      priceGrosze: 9000,
    },
    {
      ...row,
      id: 'large',
      variantLabel: '100 ml',
      available: true,
      name: 'Clay · 100 ml',
      priceGrosze: 12000,
      courier: false,
    },
  ];
  const salon = { name: 'Studio', slug: 'studio', addressLine: '', city: '' };
  expect(salonCards(products)).toEqual([products[1]]);
  const currency = 'test';
  const rows = products.map((item) => ({
    ...salonShopProduct(
      salon,
      { currency, fulfillment: ['shipping', 'pickup_at_salon'], products },
      item,
    ),
    category: item.category,
    ean: null,
    fromPriceGrosze: item.priceGrosze,
  }));
  const cards = groupProducts(rows);
  expect(cards).toHaveLength(1);
  const card = cards[0]!;
  expect(card.name).toBe('Clay');
  expect(card.fromPriceGrosze).toBe(12000);
  expect(card.offers[0]).toMatchObject({
    productId: 'large',
    fulfillment: ['pickup_at_salon'],
    compareAtPriceGrosze: 14000,
    lowestPrice30dGrosze: 13000,
  });
  expect(sizeName(card.name, card.offers[0]!)).toBe('Clay · 100 ml');
  expect(basketTotals([rows[1]!]).get(currency)).toBe(12000);
});
