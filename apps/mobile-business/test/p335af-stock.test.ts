import { expect, it, vi } from 'vitest';
import type { BusinessApi, ProductList } from '../src/api';
import {
  checkDelivery,
  orderQuantity,
  parseDelivery,
  parseStock,
  stockSubmission,
  visitSaleProducts,
} from '../src/stock';

it.each([
  [1.5, null, 4.2, 4],
  [1, 3.5, 0, 3],
  [-1, 3, NaN, 4],
  [null, Infinity, 2, 2],
  [null, null, -2, 1],
] as const)(
  'suggests whole pieces for stock %s, threshold %s and sales %s',
  (stockQuantity, effectiveLowStockAt, sold, expected) => {
    expect(orderQuantity({ stockQuantity, effectiveLowStockAt }, sold)).toBe(expected);
  },
);

it.each(['-1', '0.5', '2,5', '100001'])('rejects %j for both stock and deliveries', (text) => {
  expect(parseStock(text)).toBeUndefined();
  expect(parseDelivery(text)).toBeUndefined();
});

it('distinguishes blank, zero and a positive delivery', () => {
  expect(parseStock(' ')).toBeNull();
  expect(parseStock('0')).toBe(0);
  expect(parseDelivery(' ')).toBeNull();
  expect(parseDelivery('0')).toBeUndefined();
  expect(parseDelivery('1')).toBe(1);
});

it('offers no products from a partial response', () => {
  expect(visitSaleProducts({} as ProductList)).toEqual([]);
});

it('does not confirm an empty delivery', async () => {
  const api = { products: async () => ({ products: [] }) } as unknown as BusinessApi;
  expect((await checkDelivery(api, 'org', 'loc', [])).status).toBe('unknown');
});

it('reuses the submission for a retry only while quantities match', () => {
  const line = { productId: 'p', quantity: 1, before: 0 };
  const first = stockSubmission(null, [line]);
  expect(stockSubmission(first, [{ ...line }])).toBe(first);
  expect(stockSubmission(first, [{ ...line, quantity: 2 }]).key).not.toBe(first.key);
});

it('rechecks the same delivery after a failed history read without counting it twice', async () => {
  const lines = [{ productId: 'p', quantity: 2, before: 1 }];
  const api = {
    products: async () => ({ products: [{ id: 'p', stockQuantity: 3 }] }),
    stockHistory: vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        movements: [{ kind: 'delivery', change: 2, quantityAfter: 3 }],
      }),
  } as unknown as BusinessApi;
  await expect(checkDelivery(api, 'org', 'loc', lines)).rejects.toThrow('offline');
  const retry = await checkDelivery(api, 'org', 'loc', lines);
  expect(retry.status).toBe('received');
  expect(retry.products[0]?.stockQuantity).toBe(3);
  expect(await checkDelivery(api, 'org', 'loc', lines)).toEqual(retry);
});
