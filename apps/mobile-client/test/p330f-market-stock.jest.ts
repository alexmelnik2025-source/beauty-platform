import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopProduct } from '../src/api';
import { isSoldOut, updateBasketRows, type FreshStock } from '../src/screens/market/basketStock';
import type { StockItem } from '../src/screens/market/catalog';
import { salonRow } from '../src/screens/market/marketStock';
import { useBasketStock } from '../src/screens/market/useBasketStock';
import { useMarketStock } from '../src/screens/market/useMarketStock';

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

type Shop = Awaited<ReturnType<ClientApi['salonProducts']>>;
const salon = { slug: 'studio', name: 'Studio', city: '', addressLine: '' };
const shop: Shop = {
  currency: 'PLN',
  fulfillment: ['pickup_at_salon'],
  products: ['oil', 'wax'].map((id) => ({
    id,
    name: id,
    brand: null,
    category: null,
    description: null,
    photoId: null,
    catalogProductId: null,
    priceGrosze: 2500,
    available: true,
  })),
};
// Oil has zero pieces left and wax has disappeared from the salon's list.
const depleted: Shop = { ...shop, products: [{ ...shop.products[0]!, available: false }] };

async function mount(salonProducts: ClientApi['salonProducts']) {
  // The Market lists the same stock as cards of the shared shop.
  const readShop = async (_: unknown, options?: { signal?: AbortSignal }) => {
    const list = await salonProducts('studio', options?.signal);
    const products = list.products.map((item) => ({
      ...salonRow(salon, list, item, undefined),
      id: 'card-' + item.id,
    })) as ShopProduct[];
    return { products, page: 1, pageSize: 24, total: products.length };
  };
  const api = { salonProducts, shop: readShop } as unknown as ClientApi;
  const items = shop.products.map((item) => salonRow(salon, shop, item, undefined));
  const basket = new Map(items.map((row) => [row.id, 1]));
  const onFresh = jest.fn<(fresh: FreshStock) => void>();
  const onRead = jest.fn<(rows: StockItem[]) => void>();
  let market: ReturnType<typeof useMarketStock>;
  let cart: ReturnType<typeof useBasketStock>;
  function Probe() {
    market = useMarketStock(api, undefined, true, '', null, undefined, onRead);
    cart = useBasketStock(api, items, basket, onFresh);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return {
    items,
    basket,
    onFresh,
    onRead,
    get market() {
      return market;
    },
    get cart() {
      return cart;
    },
  };
}

it.each([depleted, { ...shop, products: [] }])(
  'blocks checkout for sold-out and removed salon products (%#)',
  async (response) => {
    const test = await mount(async () => response);
    expect(test.market.busy).toBe(false);
    expect(test.market.rows.map((row) => row.id)).toEqual(response.products.map((item) => item.id));
    expect(test.market.rows.every(isSoldOut)).toBe(true);
    const fresh = test.onFresh.mock.calls[0]![0];
    expect(fresh.get('salon:wax')).toBeNull();
    expect(updateBasketRows(test.items, fresh, test.basket).map(isSoldOut)).toEqual([true, true]);
    for (const item of test.items) {
      await act(async () => {
        expect(await test.cart.confirm([item], false)).toBe(false);
      });
    }
  },
);

it('ignores late positive stock after a double retry finds zero pieces', async () => {
  let resolve!: (shop: Shop) => void;
  const pending = new Promise<Shop>((done) => {
    resolve = done;
  });
  const read = jest
    .fn<ClientApi['salonProducts']>()
    .mockReturnValueOnce(pending)
    .mockReturnValueOnce(pending)
    .mockResolvedValue(depleted);
  const test = await mount(read);
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => {
    test.cart.retry();
    test.cart.retry();
    test.market.retry();
    test.market.retry();
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(read).toHaveBeenCalledTimes(4);
  await act(async () => {
    resolve(shop);
  });
  expect(test.onRead).toHaveBeenCalledTimes(1);
  expect(test.onRead).toHaveBeenCalledWith(test.market.rows);
  expect(test.market.rows).toMatchObject([{ id: 'oil', offers: [{ available: false }] }]);
  expect(test.onFresh).toHaveBeenCalledTimes(1);
  expect(test.onFresh.mock.calls[0]![0].get('salon:oil')).toMatchObject({
    offers: [{ available: false }],
  });
});

it('discards salon stock and refuses pending checkout after leaving the screens', async () => {
  let resolve!: (shop: Shop) => void;
  const pending = new Promise<Shop>((done) => {
    resolve = done;
  });
  const read = jest.fn<ClientApi['salonProducts']>().mockReturnValue(pending);
  const test = await mount(read);
  const confirmation = test.cart.confirm(test.items, false);
  expect(read).toHaveBeenCalledTimes(3);
  await act(async () => root.render(null));
  expect(read.mock.calls.map(([, signal]) => signal?.aborted)).toEqual([true, true, true]);
  resolve(shop);
  await expect(confirmation).resolves.toBe(false);
  expect(test.onRead).not.toHaveBeenCalled();
  expect(test.onFresh).not.toHaveBeenCalled();
});
