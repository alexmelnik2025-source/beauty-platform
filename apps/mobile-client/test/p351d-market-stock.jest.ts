import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopList, ShopProduct } from '../src/api';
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

function product(id: string): ShopProduct {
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
        productId: id + '-local',
        available: true,
        priceGrosze: 2500,
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
      },
    ],
  };
}

function mount(shop: ClientApi['shop']) {
  const api = { shop } as unknown as ClientApi;
  const onRead = jest.fn<(rows: StockItem[]) => void>();
  let stock!: ReturnType<typeof useMarketStock>;
  function Probe({ query }: { query: string }) {
    stock = useMarketStock(api, false, 'market', 'PL', true, query, null, undefined, onRead);
    return null;
  }
  function search(query: string) {
    act(() => root.render(createElement(Probe, { query })));
  }
  search('');
  return {
    search,
    onRead,
    get stock() {
      return stock;
    },
  };
}

async function tick(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

it('keeps an empty search final despite a stale total and a late unfiltered page', async () => {
  const late = Promise.withResolvers<ShopList>();
  const shop = jest
    .fn<ClientApi['shop']>()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ products: [], page: 1, pageSize: 1, total: 3 });
  const market = mount(shop);
  await tick();
  market.search('  foam  ');
  await tick(250);
  expect(shop.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(shop.mock.calls[1]![0]).toMatchObject({ q: 'foam', page: 1 });
  expect(market.stock).toMatchObject({ rows: [], busy: false, more: false });
  expect(market.stock.loadMore).toBeUndefined();
  late.resolve({ products: [product('oil')], page: 1, pageSize: 1, total: 3 });
  await tick();
  expect(market.stock.rows).toEqual([]);
  expect(market.stock.failure).toBeUndefined();
  expect(market.onRead.mock.calls).toEqual([[[]]]);
});

it('retires a card without offers and keeps an unbranded neighbour searchable by salon', async () => {
  const shop = jest.fn<ClientApi['shop']>().mockResolvedValue({
    products: [product('oil'), product('foam')],
    page: 1,
    pageSize: 2,
    total: 2,
  });
  const market = mount(shop);
  await tick();
  act(() => market.stock.refreshCard('oil', { ...product('oil'), offers: [] }));
  expect(market.stock.rows.map((row) => row.id)).toEqual(['foam-local']);
  const cards = catalogResults(market.stock.rows, emptyMarketSelection, null, ' STUDIO ', 'pl');
  expect(cards).toMatchObject([
    { id: 'catalog-foam', name: 'foam', brand: null, offers: [{ productId: 'foam-local' }] },
  ]);
});

it('retains the first page on timeout and announces only fresh rows when retrying page two', async () => {
  const late = Promise.withResolvers<ShopList>();
  const shop = jest
    .fn<ClientApi['shop']>()
    .mockResolvedValueOnce({ products: [product('oil')], page: 1, pageSize: 1, total: 2 })
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ products: [product('foam')], page: 2, pageSize: 1, total: 2 });
  const market = mount(shop);
  await tick();
  const first = offerRows(product('oil'), 'PL');
  act(() => market.stock.loadMore!());
  await tick(30_000);
  expect(market.stock.failure).toBeInstanceOf(TypeError);
  expect(market.stock.busy).toBe(false);
  expect(market.stock.rows).toEqual(first);
  expect(shop.mock.calls[1]![1]?.signal?.aborted).toBe(true);
  act(() => market.stock.retry());
  expect(market.stock.busy).toBe(true);
  expect(market.stock.failure).toBeUndefined();
  await tick();
  expect(shop.mock.calls.map(([query]) => query?.page)).toEqual([1, 2, 2]);
  const second = offerRows(product('foam'), 'PL');
  expect(market.stock.rows).toEqual([...first, ...second]);
  late.resolve({ products: [product('old')], page: 2, pageSize: 1, total: 3 });
  await tick();
  expect(market.stock).toMatchObject({ busy: false, more: false, page: 2 });
  expect(market.stock.rows).toEqual([...first, ...second]);
  expect(market.onRead.mock.calls).toEqual([[first], [second]]);
});
