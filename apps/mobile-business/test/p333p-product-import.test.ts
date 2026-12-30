import { expect, it, vi } from 'vitest';
import { basePreview, importSelected, startProgress } from '../src/productImport';

const products = [
  { externalId: '01', name: 'Wax', priceGrosze: null, stock: 0 },
  { externalId: '02', name: 'Oil', priceGrosze: 1200, stock: null },
];

async function preview() {
  return basePreview(vi.fn().mockResolvedValue({ page: 1, hasMore: false, products }));
}

it('keeps missing Base prices and unknown stock distinct from zero stock', async () => {
  expect((await preview()).products).toEqual([
    { key: '01', name: 'Wax', priceGrosze: null, stock: 0 },
    { key: '02', name: 'Oil', priceGrosze: 1200, stock: null },
  ]);
});

it('retries the whole Base batch after a missing skip reason and counts it only once', async () => {
  const data = await preview();
  const result = { created: 1, updated: 0, skipped: [{ externalId: '01', reason: 'NO_PRICE' }] };
  const fromBase = vi
    .fn()
    .mockResolvedValueOnce({ ...result, skipped: [{ externalId: '01' }] })
    .mockResolvedValue(result);
  const progress = startProgress(0);
  const run = () =>
    importSelected(
      { fromBase, fromFile: vi.fn(), page: vi.fn(), preview: vi.fn() },
      data,
      new Set(['01', '02']),
      { online: false, inSalonShop: true },
      new AbortController().signal,
      progress,
    );
  await expect(run()).rejects.toThrow('Incomplete import result');
  expect(progress).toEqual(startProgress(0));
  await run();
  expect(await run()).toEqual({ loaded: 1, skipped: 1, reasons: new Map([['NO_PRICE', 1]]) });
  expect(fromBase).toHaveBeenCalledTimes(2);
  expect(fromBase.mock.calls[1]?.[0]).toEqual(fromBase.mock.calls[0]?.[0]);
});
