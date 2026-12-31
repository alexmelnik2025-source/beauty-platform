import { expect, it, vi } from 'vitest';
import { importSelected, startProgress } from '../src/productImport';

// Run the real CSV reader without compiling NestJS decorators under Expo's tsconfig.
const { parseFeed } = await vi.importActual<{
  parseFeed(csv: string): {
    rows: { key: string; name: string; stock: number | null }[];
    unreadable: number;
  };
}>('../../api/src/shop/integrations/feed-parser');

const ean = '0123456789012';

it.each([
  [';', '"Wax; ""Soft"""', '12,99', 'Wax; "Soft"'],
  [',', '"Wax, ""Soft"""', '"12,99"', 'Wax, "Soft"'],
])('reads BOM, blank lines, quotes and repeated EAN in %s CSV', (sep, label, price, name) => {
  const csv = [
    '\uFEFFEAN' + sep + 'Name' + sep + 'Price',
    '',
    [ean, label, price].join(sep),
    '   ',
    [ean, 'Duplicate', '99'].join(sep),
    '',
  ].join('\r\n');
  const { rows, unreadable } = parseFeed(csv);
  expect(rows).toEqual([expect.objectContaining({ key: ean, ean, name, price: 12.99 })]);
  expect(unreadable).toBe(1);
});

it('does not shift an unquoted decimal comma into stock', () => {
  const { rows, unreadable } = parseFeed('EAN,Name,Price,Stock\n0123456789012,Wax,12,99,4');
  expect(rows).toEqual([]);
  expect(unreadable).toBe(1);
});

it('does not mark both SKUs with the same EAN done if the response repeats one skipped key', async () => {
  const { rows, unreadable } = parseFeed(`SKU;EAN;Name\nA;${ean};Wax\nB;${ean};Oil`);
  expect(rows.map((row) => row.key)).toEqual(['A', 'B']);
  const products = rows.map((row) => ({ ...row, priceGrosze: null }));
  const progress = startProgress(unreadable);
  const skipped = products.map(({ key }) => ({ key, reason: 'NO_PRICE' }));
  const fromFile = vi
    .fn()
    .mockResolvedValueOnce({ created: 0, updated: 0, skipped: [skipped[0], skipped[0]] })
    .mockResolvedValueOnce({ created: 0, updated: 0, skipped });
  const run = () =>
    importSelected(
      { fromFile, fromBase: vi.fn(), preview: vi.fn(), page: vi.fn() },
      { feedId: 'csv', products, unreadable },
      new Set(['A', 'B']),
      { online: false, inSalonShop: true },
      new AbortController().signal,
      progress,
    );
  await expect(run()).rejects.toThrow('Incomplete import result');
  expect(progress).toEqual(startProgress(0));
  expect(await run()).toMatchObject({ loaded: 0, skipped: 2 });
  expect([...progress.done]).toEqual(['A', 'B']);
});
