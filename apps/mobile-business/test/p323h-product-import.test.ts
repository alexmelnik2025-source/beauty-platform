import { expect, it, vi } from 'vitest';
import { importSelected, startProgress, type Preview } from '../src/productImport';

const channels = { inSalonShop: true, online: false };
const wax = { key: '001', name: 'Wax', priceGrosze: 1299, stock: null };
const result = { created: 1, updated: 0, skipped: [] };

function setup(products: Preview['products'], unreadable = 0) {
  const fromFile = vi.fn().mockResolvedValue(result);
  const api = { fromFile, fromBase: vi.fn(), page: vi.fn(), preview: vi.fn() };
  const progress = startProgress(unreadable);
  const run = () =>
    importSelected(
      api,
      { feedId: 'csv', products, unreadable },
      new Set(['001', '002']),
      channels,
      new AbortController().signal,
      progress,
    );
  return { api, progress, run };
}

it.each([0, 3])('does not send an empty preview with %i unreadable rows', async (unreadable) => {
  const { api, run } = setup([], unreadable);
  expect(await run()).toEqual(startProgress(unreadable).summary);
  expect(api.fromFile).not.toHaveBeenCalled();
  expect(api.fromBase).not.toHaveBeenCalled();
});

it('sends only keys for rows with extra columns, decimal commas and missing prices', async () => {
  // The server parses "12,99" into grosze and counts rows without a name or key.
  const priced = { ...wax, brand: 'A', sku: '001' };
  const missing = { key: '002', name: 'Oil', priceGrosze: null, stock: 0 };
  const { api, run } = setup([priced, missing], 2);
  api.fromFile.mockResolvedValue({ ...result, skipped: [{ key: '002', reason: 'NO_PRICE' }] });
  expect(await run()).toEqual({
    loaded: 1,
    skipped: 3,
    reasons: new Map([
      ['unreadable', 2],
      ['NO_PRICE', 1],
    ]),
  });
  expect(api.fromFile.mock.calls[0]?.slice(0, 2)).toEqual([
    'csv',
    [
      { key: '001', ...channels },
      { key: '002', ...channels },
    ],
  ]);
});

it('submits a repeated preview key once even across the batch boundary', async () => {
  const { api, run } = setup(Array(501).fill(wax));
  expect(await run()).toMatchObject({ loaded: 1, skipped: 0 });
  expect(api.fromFile).toHaveBeenCalledTimes(1);
  expect(api.fromFile.mock.calls[0]?.[1]).toEqual([{ key: '001', ...channels }]);
});

it('keeps progress unchanged when a skipped row is incomplete and allows retry', async () => {
  const { api, run, progress } = setup([wax], 1);
  api.fromFile.mockResolvedValueOnce({ created: 0, updated: 0, skipped: [null] });
  await expect(run()).rejects.toThrow();
  expect(progress).toEqual(startProgress(1));
  expect(await run()).toMatchObject({ loaded: 1, skipped: 1 });
});
