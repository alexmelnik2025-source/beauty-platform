import { expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ShopOffer, type ShopProduct } from '../src/api';
import { savedStock } from '../src/screens/market/marketStock';
import { markOfferSoldOut } from '../src/shop';

const free: ShopOffer = {
  productId: 'oil',
  priceGrosze: 0,
  currency: 'PLN',
  available: true,
  salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
  fulfillment: ['pickup_at_salon'],
};

function card(id: string): ShopProduct {
  return {
    id,
    name: 'Oil',
    category: 'beard',
    brand: null,
    photoId: null,
    ean: null,
    description: null,
    fromPriceGrosze: 0,
    offers: [{ ...free, productId: 'local-' + id }],
  };
}

it('keeps both sold-out offers including the free one and leaves another offer available', () => {
  const partial = { ...free };
  Reflect.deleteProperty(partial, 'salon');
  const other = { ...free, productId: 'balm', priceGrosze: 1200 };
  const mixed = { ...card('oil'), offers: [null, partial, free, other] as ShopOffer[] };
  const expected = structuredClone([
    other,
    { ...partial, available: false },
    { ...free, available: false },
  ]);
  expect(markOfferSoldOut(mixed, 'oil').offers).toStrictEqual(expected);
});

function shop() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const shopProduct = vi.spyOn(api, 'shopProduct').mockImplementation(async (id) => card(id));
  return { api, shopProduct };
}

it.each([false, true])(
  'waits for all four saved cards before loading the fifth (abort: %s)',
  async (abort) => {
    const { api, shopProduct } = shop();
    const controller = new AbortController();
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const pending = ids.slice(0, 4).map(() => Promise.withResolvers<ShopProduct>());
    for (const request of pending) shopProduct.mockReturnValueOnce(request.promise);
    const requested = () => shopProduct.mock.calls.map(([id]) => id);
    const result = savedStock(
      api,
      ids.map((id) => 'catalog-' + id),
      controller.signal,
      'PL',
    );
    expect(requested()).toEqual(ids.slice(0, 4));
    for (const i of [3, 0, 2]) pending[i]!.resolve(card(ids[i]!));
    // Let completed requests run their continuations while the second card is still pending.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requested()).toEqual(ids.slice(0, 4));
    if (abort) controller.abort();
    pending[1]!.resolve(card('b'));
    const rows = await result;
    const expected = abort ? ids.slice(0, 4) : ids;
    expect(requested()).toEqual(expected);
    expect(rows.map((row) => row.id)).toEqual(expected.map((id) => 'local-' + id));
  },
);

it('skips missing saved cards but propagates a server failure', async () => {
  const { api, shopProduct } = shop();
  const signal = new AbortController().signal;
  shopProduct.mockRejectedValueOnce(new ApiError(404, 'Missing'));
  const rows = await savedStock(api, ['catalog-a', 'catalog-b'], signal, 'PL');
  expect(rows.map((row) => row.id)).toEqual(['local-b']);
  const failure = new ApiError(500, 'Server error');
  shopProduct.mockRejectedValueOnce(failure);
  await expect(savedStock(api, ['catalog-a'], signal, 'PL')).rejects.toBe(failure);
});
