import { expect, it, jest } from '@jest/globals';
import { ApiError, type BusinessApi, type Product } from '../src/api';
import { BusinessNetwork, OfflineError } from '../src/network';
import { confirmedStocktake, loadStocktake } from '../src/screens/StocktakeCard';
import { deliveryErrorProduct, remainingDelivery } from '../src/screens/DeliveryCard';
import { checkDelivery } from '../src/stock';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/ProductSalesSection', () => ({}));

const lines = [
  { productId: 'wax', before: 3, quantity: 2 },
  { productId: 'oil', before: 1, quantity: 4 },
];
const product = (id: string, stockQuantity: number) => ({ id, stockQuantity }) as Product;
it('confirms only a complete submitted count and excludes first counts from differences', () => {
  const counts = [...lines, { productId: 'new', before: null, quantity: 8 }];
  const products = [product('oil', 4), product('new', 8), product('wax', 2)];
  expect(confirmedStocktake(counts, products)).toEqual({
    products,
    changed: 3,
    missingPieces: 1,
    extraPieces: 3,
  });
  expect(confirmedStocktake(null, products)).toBeNull();
  expect(confirmedStocktake(counts, products.slice(1))).toBeNull();
  expect(confirmedStocktake(counts, [...products, product('wax', 3)])).toBeNull();
});

it('releases a stalled restored draft and routes the offline retry back to its loader', async () => {
  jest.useFakeTimers();
  try {
    const network = new BusinessNetwork();
    const retry = jest.fn();
    const products: BusinessApi['products'] = (_org, _loc, signal) =>
      network.send(() => new Promise<never>(() => {}), true, signal);
    const { controller, request } = loadStocktake(
      { products },
      { orgId: 'org', locationId: 'loc' },
      retry,
    );
    const failed = expect(request).rejects.toBeInstanceOf(OfflineError);
    await jest.advanceTimersByTimeAsync(30000);
    await failed;
    network.snapshot()?.retry?.();
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(1);
    controller.abort();
  } finally {
    jest.useRealTimers();
  }
});

it.each<[number, number, string]>([
  [5, 2, 'received'],
  [5, 1, 'unknown'],
  [3, 0, 'unreceived'],
])(
  'checks a lost receipt against stock %i and delivery change %i',
  async (stock, change, status) => {
    const api = {
      products: async () => ({ products: [product('wax', stock)] }),
      stockHistory: async () => ({
        movements: change ? [{ kind: 'delivery', change, quantityAfter: stock }] : [],
      }),
    } as unknown as BusinessApi;
    expect((await checkDelivery(api, 'org', 'loc', lines.slice(0, 1))).status).toBe(status);
  },
);

it('clears only received quantities and preserves later edits and other suppliers', () => {
  const draft = { supplier: 'A', pieces: { wax: '02', oil: '7', soap: '3' } };
  expect(remainingDelivery(draft, lines)).toEqual({
    supplier: '',
    pieces: { oil: '7', soap: '3' },
  });
});

it('locates rejected delivery items by submitted index or an unambiguous limit', () => {
  const bad = new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
    { path: 'items.1.quantity', message: 'Invalid' },
  ]);
  expect(deliveryErrorProduct(bad, lines)).toBe('oil');
  const limit = new ApiError(409, 'Limit', 'STOCK_LIMIT');
  expect(deliveryErrorProduct(limit, lines)).toBeUndefined();
  expect(
    deliveryErrorProduct(limit, [...lines, { productId: 'soap', before: 100000, quantity: 1 }]),
  ).toBe('soap');
  expect(deliveryErrorProduct(new ApiError(408, 'Timeout'), lines.slice(0, 1))).toBeUndefined();
});
