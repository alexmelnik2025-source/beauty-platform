import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError, ClientApi, type ShopProduct } from '../src/api';
import { savedStock } from '../src/screens/market/marketStock';
import { useMarketStock } from '../src/screens/market/useMarketStock';

jest.mock('../src/storage', () => ({}));

const ids = ['a', 'b', 'c', 'd', 'e'];
const saved = ids.map((id) => 'catalog-' + id);

function card(id: string): ShopProduct {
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
        productId: 'local-' + id,
        available: true,
        priceGrosze: 2500,
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
      },
    ],
  };
}

function setup() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'shopProduct').mockImplementation(async (id) => card(id));
  const requested = () => read.mock.calls.map(([id]) => id);
  return { api, read, requested };
}

function holdFirstFour(read: ReturnType<typeof setup>['read']) {
  return ids.slice(0, 4).map((id) => {
    let finish!: () => void;
    read.mockReturnValueOnce(
      new Promise<ShopProduct>((resolve) => {
        finish = () => resolve(card(id));
      }),
    );
    return finish;
  });
}

it('waits for the last of four reads and keeps saved order across batches', async () => {
  const { api, read, requested } = setup();
  const finish = holdFirstFour(read);
  const { signal } = new AbortController();
  const rows = savedStock(api, saved, signal, 'PL');
  expect(requested()).toEqual(['a', 'b', 'c', 'd']);
  finish[3]!();
  finish[0]!();
  finish[2]!();
  await jest.advanceTimersByTimeAsync(0);
  expect(requested()).toEqual(['a', 'b', 'c', 'd']);
  finish[1]!();
  expect((await rows).map((row) => row.catalogProductId)).toEqual(ids);
  expect(requested()).toEqual(ids);
  expect(read).toHaveBeenLastCalledWith('e', { signal, country: 'PL' });
});

it('skips missing and incomplete cards without losing the next batch', async () => {
  const { api, read } = setup();
  read
    .mockRejectedValueOnce(new ApiError(404, 'Gone'))
    .mockResolvedValueOnce({ ...card('b'), offers: [] })
    .mockResolvedValueOnce({ id: 'c' } as ShopProduct)
    .mockResolvedValueOnce(card('wrong'));
  const rows = await savedStock(api, saved, new AbortController().signal);
  expect(rows.map((row) => row.id)).toEqual(['local-e']);
});

it('does not request anything for an empty list or an already cancelled read', async () => {
  const { api, read } = setup();
  const controller = new AbortController();
  await expect(savedStock(api, [], controller.signal)).resolves.toEqual([]);
  controller.abort();
  await expect(savedStock(api, saved, controller.signal)).resolves.toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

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

async function mount(api: ClientApi) {
  const onRead = jest.fn();
  let stock: ReturnType<typeof useMarketStock>;
  function Probe() {
    stock = useMarketStock(api, false, 'market', 'PL', true, '', null, saved, onRead);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return {
    onRead,
    get stock() {
      return stock;
    },
  };
}

it('cancels the first batch on exit and ignores late responses without starting the fifth read', async () => {
  const { api, read, requested } = setup();
  const finish = holdFirstFour(read);
  const view = await mount(api);
  expect(requested()).toEqual(['a', 'b', 'c', 'd']);
  expect(view.stock.busy).toBe(true);
  await act(async () => root.render(null));
  for (const [, options] of read.mock.calls) expect(options?.signal.aborted).toBe(true);
  await act(async () => {
    finish.forEach((resolve) => resolve());
  });
  expect(requested()).toEqual(['a', 'b', 'c', 'd']);
  expect(view.onRead).not.toHaveBeenCalled();
});

it.each([{ error: new ApiError(500, 'Server error') }, { error: new TypeError('Offline') }])(
  'reports $error.message without partial stock and retries once on a double tap',
  async ({ error }) => {
    const { api, read, requested } = setup();
    read.mockRejectedValueOnce(error);
    const view = await mount(api);
    expect(view.stock.failure).toBe(error);
    expect(view.stock.busy).toBe(false);
    expect(view.stock.rows).toEqual([]);
    expect(view.onRead).not.toHaveBeenCalled();
    expect(requested()).toEqual(['a', 'b', 'c', 'd']);
    await act(async () => {
      view.stock.retry();
      view.stock.retry();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(requested()).toEqual(['a', 'b', 'c', 'd', ...ids]);
    expect(view.stock.failure).toBeUndefined();
    expect(view.stock.busy).toBe(false);
    expect(view.stock.rows.map((row) => row.catalogProductId)).toEqual(ids);
    expect(view.onRead).toHaveBeenCalledTimes(1);
    expect(view.onRead).toHaveBeenCalledWith(view.stock.rows);
  },
);
