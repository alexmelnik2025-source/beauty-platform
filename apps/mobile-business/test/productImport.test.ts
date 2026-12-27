import { expect, it, vi } from 'vitest';
import { basePreview, importSelected, startProgress } from '../src/productImport';
import { checkRequests } from './support/apiRequests';

const root = '/v1/organizations/a%2Fb/locations/c%20d/shop/integrations';
const feed = new Blob(['SKU,Name,Price\n1,Wax,10'], { type: 'text/csv' });
const signal = new AbortController().signal;
const channels = { inSalonShop: false, online: true };
const baseItems = [{ externalId: '1', ...channels }];
const fileItems = [{ key: 'wax', ...channels }];
checkRequests('Product import', 'ru', [
  {
    name: 'catalogue',
    method: 'GET',
    path: root + '/base/products?page=2',
    call: (api) => api.productImport('a/b', 'c d').page(2, signal),
  },
  {
    name: 'file preview',
    method: 'POST',
    path: root + '/feed',
    body: feed,
    call: (api) => api.productImport('a/b', 'c d').preview(feed, feed.type, signal),
  },
  {
    name: 'Base',
    method: 'POST',
    path: root + '/base/import',
    body: { items: baseItems },
    call: (api) => api.productImport('a/b', 'c d').fromBase(baseItems, signal),
  },
  {
    name: 'file',
    method: 'POST',
    path: root + '/feed/f%2F1/import',
    body: { items: fileItems },
    call: (api) => api.productImport('a/b', 'c d').fromFile('f/1', fileItems, signal),
  },
]);

const product = (id: number) => ({
  externalId: String(id),
  name: 'Wax',
  priceGrosze: 1200,
  stock: 2,
  sku: null,
  ean: null,
  importedProductId: null,
  catalogProductId: null,
});
const result = {
  created: 1,
  updated: 0,
  skipped: [],
  cardsCreated: 0,
  cardsMatched: 0,
  photosAdded: 0,
};
const products = Array.from({ length: 504 }, (_, id) => ({ ...product(id), key: String(id) }));
const selected = new Set(products.filter((p) => p.key !== '2').map((p) => p.key));

it('loads every page once and deduplicates overlapping Base ids', async () => {
  const read = vi.fn(async (page: number) => ({
    page,
    hasMore: page < 3,
    products: [product(page), product(page + 1)],
  }));
  const preview = await basePreview(read);
  expect(read.mock.calls).toEqual([[1], [2], [3]]);
  expect(preview.products.map((row) => row.key)).toEqual(['1', '2', '3', '4']);
});

it('sends only selected Base products and counts both new and renewed products across batches', async () => {
  const fromBase = vi.fn(async (items: typeof baseItems) => ({
    ...result,
    updated: items.length - 2,
    skipped: [{ externalId: items[0]!.externalId, reason: 'NO_PRICE' as const }],
  }));
  const summary = await importSelected(
    { fromBase, fromFile: vi.fn(), page: vi.fn(), preview: vi.fn() },
    { feedId: null, unreadable: 0, products },
    selected,
    channels,
    signal,
  );
  expect(fromBase.mock.calls.map(([items]) => items.length)).toEqual([200, 200, 103]);
  expect(fromBase.mock.calls.flatMap(([items]) => items)).toEqual(
    [...selected].map((externalId) => ({ externalId, ...channels })),
  );
  expect(summary).toEqual({ loaded: 500, skipped: 3, reasons: new Map([['NO_PRICE', 3]]) });
});

it('counts unreadable rows once and never submits the unchecked file row', async () => {
  const fromFile = vi.fn(async (_id: string, items: typeof fileItems) => ({
    ...result,
    updated: items.length - 2,
    skipped: [{ key: items[0]!.key, reason: 'OTHER_CURRENCY' as const }],
  }));
  const summary = await importSelected(
    { fromFile, fromBase: vi.fn(), page: vi.fn(), preview: vi.fn() },
    { feedId: 'file', unreadable: 3, products },
    selected,
    channels,
    signal,
  );
  expect(fromFile.mock.calls.map(([id, items]) => [id, items.length])).toEqual([
    ['file', 500],
    ['file', 3],
  ]);
  expect(fromFile.mock.calls.flatMap(([, items]) => items)).toEqual(
    [...selected].map((key) => ({ key, ...channels })),
  );
  expect(summary).toEqual({
    loaded: 501,
    skipped: 5,
    reasons: new Map([
      ['unreadable', 3],
      ['OTHER_CURRENCY', 2],
    ]),
  });
});

it('stops after a failed batch without reporting success or retrying writes', async () => {
  const fromBase = vi
    .fn()
    .mockResolvedValueOnce({ ...result, created: 200 })
    .mockRejectedValueOnce(new Error('lost'));
  await expect(
    importSelected(
      { fromFile: vi.fn(), fromBase, page: vi.fn(), preview: vi.fn() },
      { feedId: null, unreadable: 0, products },
      selected,
      channels,
      signal,
    ),
  ).rejects.toThrow('lost');
  expect(fromBase).toHaveBeenCalledTimes(2);
});

it('keeps the count of loaded products after a failed batch and retries only the rest', async () => {
  const fromBase = vi
    .fn()
    .mockResolvedValueOnce({
      ...result,
      created: 199,
      skipped: [{ externalId: '0', reason: 'CATALOG_REVIEW' }],
    })
    .mockRejectedValueOnce(new Error('lost'))
    // The lost batch was saved after all: the server renews those products.
    .mockResolvedValueOnce({ ...result, created: 0, updated: 200 })
    .mockResolvedValueOnce({ ...result, created: 103 });
  const progress = startProgress(2);
  const run = () =>
    importSelected(
      { fromFile: vi.fn(), fromBase, page: vi.fn(), preview: vi.fn() },
      { feedId: null, unreadable: 2, products },
      selected,
      channels,
      signal,
      progress,
    );
  await expect(run()).rejects.toThrow('lost');
  expect(progress.summary).toMatchObject({ loaded: 199, skipped: 3 });
  const summary = await run();
  const sent = fromBase.mock.calls.map(([items]) =>
    (items as typeof baseItems).map((item) => item.externalId),
  );
  expect(sent[2]).toEqual(sent[1]);
  expect([...sent[0]!, ...sent[2]!, ...sent[3]!]).toEqual([...selected]);
  expect(summary).toEqual({
    loaded: 502,
    skipped: 3,
    reasons: new Map([
      ['unreadable', 2],
      ['CATALOG_REVIEW', 1],
    ]),
  });
});

it('cancels a stalled file batch without committing a late result or starting another batch', async () => {
  vi.useFakeTimers();
  try {
    const late = Promise.withResolvers<typeof result>();
    const fromFile = vi.fn(
      (_id: string, _items: typeof fileItems, _signal: AbortSignal) => late.promise,
    );
    const progress = startProgress(0);
    const pending = importSelected(
      { fromFile, fromBase: vi.fn(), page: vi.fn(), preview: vi.fn() },
      { feedId: 'file', unreadable: 0, products },
      selected,
      channels,
      signal,
      progress,
    ).then(
      () => 'success',
      () => 'failed',
    );
    await vi.advanceTimersByTimeAsync(61_000);
    expect(fromFile.mock.calls[0]![2].aborted).toBe(true);
    expect(await pending).toBe('failed');
    late.resolve({ ...result, created: 500 });
    await vi.advanceTimersByTimeAsync(0);
    expect(progress.done.size).toBe(0);
    expect(fromFile).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
