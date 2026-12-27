import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopProduct } from '../src/api';
import type { FreshStock } from '../src/screens/market/basketStock';
import { offerRows, type StockItem } from '../src/screens/market/catalog';
import { useBasketStock } from '../src/screens/market/useBasketStock';
import { useMarketStock } from '../src/screens/market/useMarketStock';

jest.mock('../src/storage', () => ({}));

let root: Root;
beforeEach(() => {
  jest.useFakeTimers();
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
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

// Public offers expose availability per variant, not the number of pieces.
function card(available: number): ShopProduct {
  return {
    id: 'oil',
    name: 'Oil',
    category: 'hair_care',
    brand: null,
    ean: null,
    description: null,
    photoId: null,
    fromPriceGrosze: 2500,
    offers: ['small', 'large'].map((productId, index) => ({
      productId,
      variantLabel: productId,
      available: index < available,
      priceGrosze: 2500,
      currency: 'PLN',
      fulfillment: ['pickup_at_salon'],
      salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
    })),
  };
}

function setup() {
  const shop = jest.fn<ClientApi['shop']>();
  const shopProduct = jest.fn<ClientApi['shopProduct']>();
  const api = { shop, shopProduct } as unknown as ClientApi;
  const items = offerRows(card(2));
  const basket = new Map(items.map((row) => [row.id, 1]));
  const onFresh = jest.fn<(fresh: FreshStock) => void>();
  const onRead = jest.fn<(rows: StockItem[]) => void>();
  let market: ReturnType<typeof useMarketStock>;
  let cart: ReturnType<typeof useBasketStock>;
  function Probe() {
    market = useMarketStock(api, false, 'market', undefined, true, '', null, undefined, onRead);
    cart = useBasketStock(api, items, basket, onFresh);
    return null;
  }
  async function render() {
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
  }
  function respond(product: ShopProduct) {
    shop.mockResolvedValue({ products: [product], page: 1, pageSize: 10, total: 1 });
    shopProduct.mockResolvedValue(product);
  }
  return {
    shop,
    shopProduct,
    items,
    onFresh,
    onRead,
    render,
    respond,
    get market() {
      return market;
    },
    get cart() {
      return cart;
    },
  };
}

it.each([2, 1, 0])(
  'publishes the same stock in Market and basket with %i variants available',
  async (count) => {
    const test = setup();
    test.respond(card(count));
    await test.render();
    expect(test.market.busy).toBe(false);
    expect(test.market.rows).toHaveLength(2);
    expect(test.onRead).toHaveBeenCalledWith(test.market.rows);
    expect(test.shop).toHaveBeenCalledTimes(1);
    expect(test.shopProduct).toHaveBeenCalledTimes(1);
    const fresh = test.onFresh.mock.calls[0]![0];
    for (const [index, row] of test.items.entries()) {
      const expected = { id: row.id, offers: [{ available: index < count }] };
      expect(test.market.rows[index]).toMatchObject(expected);
      expect(fresh.get('market:' + row.id)).toMatchObject(expected);
      await act(async () => {
        expect(await test.cart.confirm([row], false)).toBe(index < count);
      });
    }
    expect(test.shopProduct).toHaveBeenCalledTimes(3);
  },
);

it('retries only the failed read requested by the user and shares a card across variants', async () => {
  const test = setup();
  const error = new Error('offline');
  test.shop.mockRejectedValueOnce(error);
  test.shopProduct.mockRejectedValueOnce(error);
  test.respond(card(2));
  await test.render();
  expect(test.market.failure).toBe(error);
  expect(test.market.busy).toBe(false);
  expect(test.cart.failure).toBe(error);
  expect(test.onRead).not.toHaveBeenCalled();
  expect(test.onFresh).toHaveBeenCalledWith(new Map());
  await test.render();
  expect(test.shop).toHaveBeenCalledTimes(1);
  expect(test.shopProduct).toHaveBeenCalledTimes(1);
  await act(async () => test.cart.retry());
  expect(test.cart.failure).toBeUndefined();
  expect(test.onFresh.mock.calls[1]![0].size).toBe(2);
  expect(test.shop).toHaveBeenCalledTimes(1);
  await act(async () => test.market.retry());
  await test.render();
  expect(test.market.failure).toBeUndefined();
  expect(test.market.rows).toHaveLength(2);
  expect(test.shop).toHaveBeenCalledTimes(2);
  expect(test.shopProduct).toHaveBeenCalledTimes(2);
});

it('aborts pending list, basket and confirmation reads and ignores late responses', async () => {
  const test = setup();
  let resolve!: (product: ShopProduct) => void;
  const pending = new Promise<ShopProduct>((done) => {
    resolve = done;
  });
  test.shop.mockImplementation(async () => ({
    products: [await pending],
    page: 1,
    pageSize: 10,
    total: 1,
  }));
  test.shopProduct.mockReturnValue(pending);
  await test.render();
  const confirmation = test.cart.confirm(test.items, false);
  const signals = [
    test.shop.mock.calls[0]![1]?.signal,
    ...test.shopProduct.mock.calls.map(([, options]) => options?.signal),
  ];
  expect(signals.map((signal) => signal?.aborted)).toEqual([false, false, false]);
  await act(async () => root.unmount());
  expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, true]);
  resolve(card(2));
  await expect(confirmation).resolves.toBe(false);
  expect(test.onFresh).not.toHaveBeenCalled();
  expect(test.onRead).not.toHaveBeenCalled();
});
