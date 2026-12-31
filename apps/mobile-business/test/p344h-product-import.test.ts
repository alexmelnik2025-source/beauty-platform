import { expect, it, vi } from 'vitest';
import { basePreview, importSelected, startProgress } from '../src/productImport';

const wax = { externalId: 'w', name: 'Wax', stock: 0, priceGrosze: 1250 };

it('continues past an empty Base page and uses the latest values for a repeated row', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ page: 1, hasMore: true, products: [wax] })
    .mockResolvedValueOnce({ page: 2, hasMore: true, products: [] })
    .mockResolvedValueOnce({
      page: 3,
      hasMore: false,
      products: [
        { ...wax, stock: 4 },
        { ...wax, externalId: 'g', name: 'Gel' },
      ],
    });
  expect((await basePreview(read)).products).toEqual([
    { key: 'w', name: 'Wax', stock: 4, priceGrosze: 1250 },
    { key: 'g', name: 'Gel', stock: 0, priceGrosze: 1250 },
  ]);
});

it.each([
  { page: 1, hasMore: false },
  { page: 2, hasMore: 0 },
])(
  'rejects a partial catalogue when the empty next page has invalid metadata %o',
  async (metadata) => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ page: 1, hasMore: true, products: [wax] })
      .mockResolvedValueOnce({ ...metadata, products: [] });
    await expect(basePreview(read)).rejects.toThrow('Invalid page');
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it.each([
  { skipped: [] },
  { skipped: [{ key: 'w', reason: '' }] },
  {
    skipped: [
      { key: 'w', reason: 'NO_PRICE' },
      { key: 'g', reason: 'NO_PRICE' },
    ],
  },
])('does not mark a file row as finished for invalid skips %j', async ({ skipped }) => {
  const fromFile = vi.fn().mockResolvedValue({ created: 0, updated: 0, skipped });
  const progress = startProgress(2);
  await expect(
    importSelected(
      { fromFile, fromBase: vi.fn(), page: vi.fn(), preview: vi.fn() },
      {
        feedId: 'file',
        unreadable: 2,
        products: [{ key: 'w', name: 'Wax', stock: 0, priceGrosze: null }],
      },
      new Set(['w']),
      { online: false, inSalonShop: true },
      new AbortController().signal,
      progress,
    ),
  ).rejects.toThrow('Incomplete import result');
  expect(progress.done.size).toBe(0);
  expect(progress.summary).toEqual({
    loaded: 0,
    skipped: 2,
    reasons: new Map([['unreadable', 2]]),
  });
});
