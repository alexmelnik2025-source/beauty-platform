import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopProduct } from '../src/api';
import { isSoldOut, updateBasketRows, type FreshStock } from '../src/screens/market/basketStock';
import { useBasketStock } from '../src/screens/market/useBasketStock';
import { catalogResults, offerRows, type StockItem } from '../src/screens/market/catalog';
import { emptyMarketSelection } from '../src/shop';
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

function card(id: string, available = true): ShopProduct {
  return {
    id,
    name: id,
    category: 'hair_care',
    brand: null,
    ean: null,
    description: null,
    photoId: null,
    fromPriceGrosze: 1500,
    offers: [
      {
        productId: id + '-local',
        marketOfferId: id + '-offer',
        available,
        priceGrosze: 1500,
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
      },
    ],
  };
}

async function tick(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

it('rechecks earlier saved cards after a second batch fails and filters out the newly sold-out seller', async () => {
  const saved = ['oil', 'wax', 'gel', 'soap', 'cream'].map((id) => 'catalog-' + id);
  const offline = new TypeError('offline');
  let retrying = false;
  const shopProduct = jest.fn<ClientApi['shopProduct']>(async (id) => {
    if (!retrying && id === 'cream') throw offline;
    const product = card(id);
    if (retrying && id === 'oil') {
      const offer = product.offers[0]!;
      product.offers = [
        { ...offer, available: false },
        {
          ...offer,
          productId: 'oil-next',
          marketOfferId: 'next-offer',
          priceGrosze: 2100,
          salon: { ...offer.salon, name: 'Next', slug: 'next' },
        },
      ];
    }
    return product;
  });
  const api = { shopProduct } as unknown as ClientApi;
  const onRead = jest.fn<(rows: StockItem[]) => void>();
  let market!: ReturnType<typeof useMarketStock>;
  function Probe() {
    market = useMarketStock(api, 'PL', true, '', null, saved, onRead);
    return null;
  }
  act(() => root.render(createElement(Probe)));
  await tick();
  expect(market.failure).toBe(offline);
  expect(market.rows).toEqual([]);
  expect(onRead).not.toHaveBeenCalled();

  retrying = true;
  act(() => market.retry());
  await tick();
  expect(market.failure).toBeUndefined();
  expect(market.busy).toBe(false);
  expect(onRead).toHaveBeenCalledTimes(1);
  expect(onRead).toHaveBeenCalledWith(market.rows);
  expect(market.rows.map((row) => row.id)).toEqual([
    'oil-local',
    'oil-next',
    'wax-local',
    'gel-local',
    'soap-local',
    'cream-local',
  ]);
  const available = { ...emptyMarketSelection, available: true };
  expect(catalogResults(market.rows, available, null, 'oil', 'pl')).toMatchObject([
    { id: 'catalog-oil', fromPriceGrosze: 2100, offers: [{ productId: 'oil-next' }] },
  ]);
  expect(catalogResults(market.rows, { ...available, salon: 'studio' }, null, 'oil', 'pl')).toEqual(
    [],
  );
});

it('discards partial checkout stock on timeout and blocks the retry when a different item sells out', async () => {
  const late = Promise.withResolvers<ShopProduct>();
  const shopProduct = jest.fn<ClientApi['shopProduct']>(async (id) => card(id));
  const api = { shopProduct } as unknown as ClientApi;
  const items = ['oil', 'wax'].flatMap((id) => offerRows(card(id)));
  const basket = new Map(items.map((row) => [row.id, 1]));
  const onFresh = jest.fn<(fresh: FreshStock) => void>();
  let cart!: ReturnType<typeof useBasketStock>;
  function Probe() {
    cart = useBasketStock(api, items, basket, onFresh);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  onFresh.mockClear();
  shopProduct.mockResolvedValueOnce(card('oil', false)).mockReturnValueOnce(late.promise);
  const first = expect(cart.confirm(items, false)).rejects.toThrow('Network request timed out');
  await tick(30000);
  await first;
  expect(onFresh).not.toHaveBeenCalled();

  shopProduct.mockResolvedValueOnce(card('oil')).mockResolvedValueOnce(card('wax', false));
  await act(async () => {
    await expect(cart.confirm(items, false)).resolves.toBe(false);
  });
  expect(onFresh).toHaveBeenCalledTimes(1);
  const updated = updateBasketRows(items, onFresh.mock.calls[0]![0], basket);
  expect(updated.map(isSoldOut)).toEqual([false, true]);
  await act(async () => {
    late.resolve(card('wax'));
  });
  expect(onFresh).toHaveBeenCalledTimes(1);
});
