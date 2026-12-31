import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopProduct } from '../src/api';
import { isSoldOut, updateBasketRows, type FreshStock } from '../src/screens/market/basketStock';
import { offerRows } from '../src/screens/market/catalog';
import { useBasketStock } from '../src/screens/market/useBasketStock';
import { sellerOrder } from '../src/shop';

jest.mock('../src/storage', () => ({}));

let root: Root;
beforeEach(() => {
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
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function card(id: string, remaining: number): ShopProduct {
  return {
    id,
    name: id,
    category: 'hair_care',
    brand: null,
    ean: null,
    description: null,
    photoId: null,
    fromPriceGrosze: 2500,
    offers: [
      {
        productId: id + '-small',
        marketOfferId: id + '-offer',
        // The public card only reports whether any pieces remain.
        available: remaining > 0,
        priceGrosze: 2500,
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
      },
    ],
  };
}

async function mount() {
  const shopProduct = jest
    .fn<ClientApi['shopProduct']>()
    .mockImplementation(async (id) => card(id, 5));
  const api = { shopProduct } as unknown as ClientApi;
  const items = ['oil', 'wax'].flatMap((id) => offerRows(card(id, 5)));
  const basket = new Map([
    ['oil-small', 3],
    ['wax-small', 1],
  ]);
  const onFresh = jest.fn<(fresh: FreshStock) => void>();
  let cart!: ReturnType<typeof useBasketStock>;
  function Probe() {
    cart = useBasketStock(api, items, basket, onFresh);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  onFresh.mockClear();
  return { shopProduct, items, basket, onFresh, confirm: () => cart.confirm(items, false) };
}

it('keeps all requested pieces for server validation until the offer sells out', async () => {
  const { shopProduct, items, basket, onFresh, confirm } = await mount();
  shopProduct.mockResolvedValueOnce(card('oil', 1));
  await act(async () => {
    await expect(confirm()).resolves.toBe(true);
  });
  const rows = updateBasketRows(items, onFresh.mock.calls[0]![0], basket);
  expect(sellerOrder(rows, basket)).toMatchObject({
    checkoutItems: [
      { productId: 'oil-offer', quantity: 3 },
      { productId: 'wax-offer', quantity: 1 },
    ],
    subtotal: 10000,
  });
  shopProduct.mockResolvedValueOnce(card('oil', 0));
  await act(async () => {
    await expect(confirm()).resolves.toBe(false);
  });
  expect(updateBasketRows(items, onFresh.mock.calls[1]![0], basket).map(isSoldOut)).toEqual([
    true,
    false,
  ]);
  expect(basket.get('oil-small')).toBe(3);
});

it('does not replace a withdrawn size with the only remaining size', async () => {
  const { shopProduct, items, basket, onFresh, confirm } = await mount();
  const oil = card('oil', 2);
  oil.offers[0]!.productId = 'oil-large';
  oil.offers[0]!.marketOfferId = 'large-offer';
  shopProduct.mockResolvedValueOnce(oil);
  await act(async () => {
    await expect(confirm()).resolves.toBe(false);
  });
  const fresh = onFresh.mock.calls[0]![0];
  expect(fresh.get('market:oil-small')).toBeNull();
  const rows = updateBasketRows(items, fresh, basket);
  expect(rows.map(isSoldOut)).toEqual([true, false]);
  expect(rows[0]!.offers[0]).toMatchObject({ productId: 'oil-small', marketOfferId: 'oil-offer' });
});

it('blocks checkout when a listed offer no longer reports availability', async () => {
  const { shopProduct, items, basket, onFresh, confirm } = await mount();
  const wax = card('wax', 2);
  Reflect.deleteProperty(wax.offers[0]!, 'available');
  shopProduct.mockResolvedValueOnce(card('oil', 5)).mockResolvedValueOnce(wax);
  await act(async () => {
    await expect(confirm()).resolves.toBe(false);
  });
  const fresh = onFresh.mock.calls[0]![0];
  expect(fresh.get('market:wax-small')).toMatchObject({ offers: [{ productId: 'wax-small' }] });
  expect(updateBasketRows(items, fresh, basket).map(isSoldOut)).toEqual([false, true]);
});

it('discards a partial checkout read when the last card fails after leaving the basket', async () => {
  const { shopProduct, onFresh, confirm } = await mount();
  const late = Promise.withResolvers<ShopProduct>();
  shopProduct.mockResolvedValueOnce(card('oil', 0)).mockReturnValueOnce(late.promise);
  const pending = confirm();
  await act(async () => root.render(null));
  expect(shopProduct.mock.calls.at(-1)![1]?.signal?.aborted).toBe(true);
  late.reject(new TypeError('offline'));
  await expect(pending).resolves.toBe(false);
  expect(onFresh).not.toHaveBeenCalled();
});
