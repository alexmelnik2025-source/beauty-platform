import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, PublicLocation, ShopProduct } from '../src/api';
import { readAddress } from '../src/screens/market/addressRead';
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

it('retries an expired address while the first reader is still mounted', async () => {
  const late = Promise.withResolvers<PublicLocation>();
  const salon = jest
    .fn<ClientApi['salon']>()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ city: '  Łódź ' } as PublicLocation);
  const api = { salon } as unknown as ClientApi;
  const show = jest.fn();
  const close = readAddress(api, 'pl', 'studio', show);
  await jest.advanceTimersByTimeAsync(30_000);
  expect(salon.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(show).not.toHaveBeenCalled();
  const closeRetry = readAddress(api, 'pl', 'studio', show);
  await jest.advanceTimersByTimeAsync(0);
  expect(show).toHaveBeenCalledWith('Łódź');
  late.resolve({ addressLine: 'Old 1', city: 'Warszawa' } as PublicLocation);
  await jest.advanceTimersByTimeAsync(0);
  expect(show).toHaveBeenCalledTimes(1);
  close();
  closeRetry();
});

function card(id: string, variants: Record<string, boolean>): ShopProduct {
  return {
    id,
    name: id,
    category: 'hair_care',
    brand: null,
    ean: null,
    description: null,
    photoId: null,
    fromPriceGrosze: 2500,
    offers: Object.entries(variants).map(([productId, available]) => ({
      productId,
      available,
      priceGrosze: 2500,
      currency: 'PLN',
      fulfillment: ['pickup_at_salon'],
      salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
    })),
  };
}

async function tick() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
}

it('drops a late saved batch and skips withdrawn cards without hiding zero stock', async () => {
  const late = Promise.withResolvers<ShopProduct>();
  const shopProduct = jest
    .fn<ClientApi['shopProduct']>()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(card('gone', {}))
    .mockResolvedValueOnce(card('wrong', { foreign: true }))
    .mockResolvedValueOnce(card('oil', { small: false }));
  const api = { shopProduct } as unknown as ClientApi;
  const onRead = jest.fn<(rows: StockItem[]) => void>();
  let market!: ReturnType<typeof useMarketStock>;
  function Probe({ saved }: { saved: string[] }) {
    market = useMarketStock(api, false, 'market', 'PL', true, '', null, saved, onRead);
    return null;
  }
  async function render(saved: string[]) {
    await act(async () => root.render(createElement(Probe, { saved })));
    await tick();
  }
  await render(['catalog-old']);
  expect(market.busy).toBe(true);
  await render(['catalog-gone', 'catalog-wax', 'catalog-oil']);
  expect(shopProduct.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(market.busy).toBe(false);
  expect(market.failure).toBeUndefined();
  expect(market.rows).toMatchObject([
    { id: 'small', country: 'PL', offers: [{ available: false }] },
  ]);
  const current = market.rows;
  await act(async () => {
    late.resolve(card('old', { old: true }));
  });
  expect(market.rows).toBe(current);
  expect(onRead).toHaveBeenCalledTimes(1);
  expect(onRead).toHaveBeenCalledWith(current);
});

async function mountBasket(shopProduct: ClientApi['shopProduct']) {
  const api = { shopProduct } as unknown as ClientApi;
  const items = offerRows(card('oil', { small: true, large: true, refill: true }));
  const basket = new Map(items.map((row) => [row.id, 1]));
  const onFresh = jest.fn<(fresh: FreshStock) => void>();
  let cart!: ReturnType<typeof useBasketStock>;
  function Probe() {
    cart = useBasketStock(api, items, basket, onFresh);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  return { items, onFresh, confirm: cart.confirm };
}

it('distinguishes a missing variant from zero stock and only keeps available updates on resend', async () => {
  const { items, onFresh, confirm } = await mountBasket(async () =>
    card('oil', { small: false, refill: true }),
  );
  const fresh = onFresh.mock.calls[0]![0];
  expect(fresh.get('market:small')).toMatchObject({ offers: [{ available: false }] });
  expect(fresh.get('market:large')).toBeNull();
  onFresh.mockClear();
  await act(async () => {
    await expect(confirm(items, false)).resolves.toBe(false);
    await expect(confirm(items, false, true)).resolves.toBe(true);
  });
  expect(onFresh.mock.calls[0]![0]).toEqual(fresh);
  expect(onFresh.mock.calls[1]![0]).toEqual(
    new Map([['market:refill', fresh.get('market:refill')]]),
  );
});

it('propagates a failed resend check without publishing a withdrawal', async () => {
  const offline = new TypeError('offline');
  const shopProduct = jest
    .fn<ClientApi['shopProduct']>()
    .mockResolvedValueOnce(card('oil', { small: true, large: true, refill: true }))
    .mockRejectedValueOnce(offline);
  const { items, onFresh, confirm } = await mountBasket(shopProduct);
  onFresh.mockClear();
  await expect(confirm(items, false, true)).rejects.toBe(offline);
  expect(onFresh).not.toHaveBeenCalled();
});
