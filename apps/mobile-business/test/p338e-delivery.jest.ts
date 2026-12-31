import { expect, it, jest } from '@jest/globals';
import { ApiError, type BusinessApi } from '../src/api';
import { checkDelivery } from '../src/stock';

const wax = { productId: 'wax', before: 3, quantity: 2 };
const oil = { productId: 'oil', before: 1, quantity: 6 };
const waxReceipt = { kind: 'delivery', change: 2, quantityAfter: 5 };
const oilReceipt = { kind: 'delivery', change: 6, quantityAfter: 7 };
type History = (typeof waxReceipt)[] | ApiError;

function delivery(waxStock: number, oilStock: number, histories: Record<string, History>) {
  const stockHistory = jest.fn(async (_org: string, _location: string, id: string) => {
    const movements = histories[id];
    if (movements instanceof ApiError) throw movements;
    return { movements };
  });
  const api = {
    products: async () => ({
      products: [
        { id: 'oil', stockQuantity: oilStock },
        { id: 'wax', stockQuantity: waxStock },
      ],
    }),
    stockHistory,
  } as unknown as BusinessApi;
  return { api, stockHistory };
}

it.each([
  { first: wax, second: oil },
  { first: oil, second: wax },
])('leaves a partial delivery unknown with $first.productId first', async ({ first, second }) => {
  const { api, stockHistory } = delivery(5, 1, { wax: [waxReceipt], oil: [] });
  await expect(checkDelivery(api, 'org', 'loc', [first, second])).resolves.toMatchObject({
    status: 'unknown',
  });
  expect(stockHistory.mock.calls).toHaveLength(2);
  expect(stockHistory).toHaveBeenCalledWith('org', 'loc', 'wax');
  expect(stockHistory).toHaveBeenCalledWith('org', 'loc', 'oil');
});

it('confirms both products against their own latest receipts', async () => {
  const { api } = delivery(5, 7, { wax: [waxReceipt], oil: [oilReceipt] });
  await expect(checkDelivery(api, 'org', 'loc', [wax, oil])).resolves.toMatchObject({
    status: 'received',
  });
});

it('treats missing history as unreceived only for unchanged stock', async () => {
  const error = new ApiError(501, 'missing');
  const histories = { wax: [], oil: error };
  const unchanged = delivery(3, 1, histories);
  await expect(checkDelivery(unchanged.api, 'org', 'loc', [wax, oil])).resolves.toMatchObject({
    status: 'unreceived',
  });
  const changed = delivery(3, 7, histories);
  await expect(checkDelivery(changed.api, 'org', 'loc', [wax, oil])).rejects.toBe(error);
});

it.each<[number, string]>([
  [99, 'unreceived'],
  [100, 'unknown'],
])('checks the history limit at %i unrelated movements', async (count, status) => {
  const { api } = delivery(3, 1, {
    wax: [],
    oil: Array.from({ length: count }, () => ({ kind: 'sale', change: -1, quantityAfter: 1 })),
  });
  await expect(checkDelivery(api, 'org', 'loc', [wax, oil])).resolves.toMatchObject({ status });
});
