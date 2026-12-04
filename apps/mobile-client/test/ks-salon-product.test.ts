import { expect, it } from 'vitest';
import { ClientApi } from '../src/api';
import { deliveryFee, salonShopProduct } from '../src/shop';

it('loads salon-only offers by slug and uses the local product ID and the salon delivery terms', async () => {
  const product = {
    id: 'local-id',
    name: 'Serum',
    priceGrosze: 4500,
    available: true,
    catalogProductId: null,
  };
  const salon = { slug: 'studio 2', name: 'Studio', city: 'Warszawa', addressLine: '' };
  const terms = {
    currency: 'PLN',
    fulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1200,
    freeShippingFromGrosze: 5000,
    shippingNote: 'DPD',
  };
  const controller = new AbortController();
  const api = new ClientApi(
    'https://test.local',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      expect(url).toBe('https://test.local/v1/public/locations/studio%202/products');
      expect(init?.signal).toBe(controller.signal);
      return Response.json({ ...terms, products: [product] });
    },
  );
  const list = await api.salonProducts(salon.slug, controller.signal);
  const detail = salonShopProduct(salon, list, list.products[0]!);
  expect(detail.offers).toEqual([
    { ...terms, productId: 'local-id', priceGrosze: 4500, available: true, salon },
  ]);
  expect(deliveryFee(detail.offers[0]!)).toBe(1200);
});
