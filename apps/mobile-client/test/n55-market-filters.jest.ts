import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopCategory, ShopList, ShopProduct } from '../src/api';
import { emptyMarketSelection } from '../src/shop';
import { priceIn, serverFilters, type Filters } from '../src/screens/market/catalog';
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

const brands = ['Morgans', 'Reuzel', 'Uppercut'];
const categories: ShopCategory[] = ['styling', 'beard', 'gifts'];
type Card = ShopProduct & { sellerCount: number; offerCount: number };
/** Three thousand would be the same: only the first page reaches the phone. */
const catalogue = Array.from({ length: 70 }, (_, i): Card => ({
  id: 'card-' + i,
  name: 'Pasta ' + String(i).padStart(2, '0'),
  brand: brands[i % 3]!,
  category: i === 69 ? 'gifts' : categories[i % 2]!,
  ean: null,
  description: null,
  photoId: null,
  fromPriceGrosze: 9000 - i * 100,
  sellerCount: i % 2 ? 2 : 1,
  offerCount: 2,
  offers: [
    {
      productId: 'offer-' + i,
      priceGrosze: 9000 - i * 100,
      currency: 'PLN',
      available: true,
      fulfillment: ['pickup_at_salon'],
      salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
    },
  ],
}));

function server() {
  return jest.fn<ClientApi['shop']>(async (query = {}) => {
    const size = query.pageSize ?? 24;
    const found = catalogue.filter(
      (card) =>
        (!query.q || card.name.toLowerCase().includes(query.q)) &&
        (!query.category || card.category === query.category) &&
        (!query.brand || card.brand === query.brand) &&
        card.fromPriceGrosze >= (query.minPriceGrosze ?? 0) &&
        card.fromPriceGrosze <= (query.maxPriceGrosze ?? Infinity),
    );
    if (query.sort === 'priceAsc') found.sort((a, b) => a.fromPriceGrosze - b.fromPriceGrosze);
    const from = query.cursor === 'start' ? 0 : Number(query.cursor);
    const prices = found.map((card) => card.fromPriceGrosze);
    const count = <T>(values: T[]) =>
      [...new Set(values)].map(
        (value) => [value, values.filter((v) => v === value).length] as const,
      );
    return {
      products: found.slice(from, from + size),
      total: found.length,
      page: 1,
      pageSize: size,
      nextCursor: from + size < found.length ? String(from + size) : null,
      facets: {
        brands: count(found.map((card) => card.brand!).sort()).map(([brand, n]) => ({
          brand,
          count: n,
        })),
        categories: count(found.map((card) => card.category)).map(([category, n]) => ({
          category,
          count: n,
        })),
        salons: found.length ? [{ slug: 'studio', name: 'Studio', count: found.length }] : [],
        available: found.length,
        minPriceGrosze: prices.length ? Math.min(...prices) : null,
        maxPriceGrosze: prices.length ? Math.max(...prices) : null,
      },
    } satisfies ShopList;
  });
}

type Look = { q?: string; category?: ShopCategory; filters?: Partial<Filters>; saved?: string[] };
function mount(shop: ClientApi['shop']) {
  const api = { shop } as ClientApi;
  let stock!: ReturnType<typeof useMarketStock>;
  function Probe({ q = '', category, filters, saved }: Look) {
    stock = useMarketStock(api, 'PL', true, q, category ?? null, saved, undefined, {
      ...emptyMarketSelection,
      ...filters,
    });
    return null;
  }
  const settle = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
  return {
    get stock() {
      return stock;
    },
    settle,
    async look(next: Look) {
      await act(async () => root.render(createElement(Probe, next)));
      await settle();
    },
    async more() {
      act(() => stock.loadMore!());
      await settle();
    },
  };
}

it('sorts and filters the whole catalogue, page after page, with the full count', async () => {
  const shop = server();
  const view = mount(shop);
  await view.look({});
  expect(view.stock.total).toBe(70);
  expect(view.stock.rows).toHaveLength(24);
  expect(shop).toHaveBeenCalledTimes(1);

  // The cheapest one is the last of the catalogue: no page read so far has it.
  await view.look({ filters: { price: 'low' } });
  expect(view.stock.rows[0]).toMatchObject({ catalogProductId: 'card-69', fromPriceGrosze: 2100 });
  await view.more();
  await view.more();
  expect(view.stock.rows).toHaveLength(70);
  expect(new Set(view.stock.rows.map((row) => row.id)).size).toBe(70);
  expect(view.stock.loadMore).toBeUndefined();
  expect(shop.mock.lastCall![0]).toMatchObject({ sort: 'priceAsc', cursor: '48' });

  await view.look({ filters: { brand: 'Reuzel', min: 3000, max: 5000, currency: 'PLN' } });
  expect(view.stock.total).toBe(7);
  expect(view.stock.rows.every((row) => row.brand === 'Reuzel')).toBe(true);
});

it('keeps every brand, category and the price limits to choose from while a filter is on', async () => {
  const shop = server();
  const view = mount(shop);
  await view.look({});
  const all = view.stock.choices!;
  expect(all).toMatchObject({ brands, range: { min: 2100, max: 9000, currency: 'PLN' } });
  // Gifts are on the last page only, and are there from the start.
  expect(all.categories).toEqual(categories);
  await view.look({ filters: { brand: 'Reuzel' } });
  expect(view.stock.choices).toEqual(all);
  await view.look({ category: 'gifts' });
  expect(view.stock.choices).toMatchObject({ brands: ['Morgans'], categories });
  // Not one reading more than the lists themselves.
  expect(shop).toHaveBeenCalledTimes(3);

  // A search typed with the filter on: its own choices are read apart, once.
  await view.look({ q: 'pasta 1', filters: { brand: 'Reuzel' } });
  expect(view.stock.choices).toMatchObject({ brands, categories });
  expect(shop.mock.calls.slice(3).map(([query]) => query)).toEqual([
    expect.objectContaining({ q: 'pasta 1', brand: 'Reuzel' }),
    { q: 'pasta 1', category: undefined, cursor: 'start', pageSize: 1 },
  ]);
  await view.look({ q: 'pasta 1', filters: { brand: 'Uppercut' } });
  expect(shop).toHaveBeenCalledTimes(6);
});

it('counts a choice on the server before it is set', async () => {
  const shop = server();
  const view = mount(shop);
  await view.look({ category: 'styling' });
  const draft = { ...emptyMarketSelection, brand: 'Uppercut' };
  await expect(view.stock.countMatches!(draft, new AbortController().signal)).resolves.toBe(12);
  expect(shop.mock.lastCall![0]).toMatchObject({ category: 'styling', pageSize: 1 });
});

it('repeats the page that failed with its own mark', async () => {
  const shop = server();
  const view = mount(shop);
  await view.look({});
  shop.mockRejectedValueOnce(new Error('offline'));
  await view.more();
  expect(view.stock.failure).toBeInstanceOf(Error);
  expect(view.stock.rows).toHaveLength(24);
  act(() => view.stock.retry());
  await view.settle();
  expect(shop.mock.lastCall![0]).toMatchObject({ cursor: '24' });
  expect(view.stock.rows).toHaveLength(48);
});

it('numbers the pages of a server that gives no marks, and says no total', async () => {
  const shop = jest.fn<ClientApi['shop']>(async (query = {}) => ({
    products: catalogue.slice(24 * (query.page! - 1), 24 * query.page!),
    total: 70,
    page: query.page!,
    pageSize: 24,
  }));
  const view = mount(shop);
  await view.look({});
  expect(view.stock.total).toBeUndefined();
  expect(view.stock.choices).toBeUndefined();
  expect(view.stock.countMatches).toBeUndefined();
  await view.more();
  expect(view.stock.rows).toHaveLength(48);
  expect(shop.mock.lastCall![0]).not.toHaveProperty('cursor');
});

it('sends the same limits the slider shows, in this country’s money only', () => {
  const filters: Filters = {
    ...emptyMarketSelection,
    price: 'high',
    salon: 'studio',
    available: true,
    min: 5000,
    max: 4000,
    currency: 'PLN',
  };
  expect(serverFilters(filters)).toEqual({
    sort: 'priceDesc',
    brand: undefined,
    salon: 'studio',
    available: true,
    minPriceGrosze: 4000,
    maxPriceGrosze: 4000,
  });
  expect(priceIn('PLN', filters)).toBe(filters);
  expect(serverFilters(priceIn('EUR', filters))).toMatchObject({
    salon: 'studio',
    minPriceGrosze: undefined,
    maxPriceGrosze: undefined,
  });
});
