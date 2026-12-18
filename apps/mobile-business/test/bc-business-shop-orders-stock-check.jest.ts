import { expect, it, jest } from '@jest/globals';
import { ApiError } from '../src/api';
import { stocktakeErrorProduct } from '../src/screens/StocktakeCard';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/HistoryScreen', () => ({}));
jest.mock('../src/screens/ProductSalesSection', () => ({}));
jest.mock('../src/formDrafts', () => ({}));

const changes = [{ productId: 'wax' }, { productId: 'oil' }];
const failure = (path: string) =>
  new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [{ path, message: 'Invalid' }]);

it('uses the index in submitted counts, including the first item', () => {
  expect(stocktakeErrorProduct(failure('counts.0.quantity'), changes)).toBe('wax');
  expect(stocktakeErrorProduct(failure('counts.1.quantity'), changes)).toBe('oil');
  expect(stocktakeErrorProduct(failure('counts.1.productId'), changes)).toBe('oil');
});

it('does not blame an arbitrary field for a batch error', () => {
  for (const path of ['counts', 'counts.2.quantity', 'items.0.quantity']) {
    expect(stocktakeErrorProduct(failure(path), changes)).toBeUndefined();
  }
  expect(stocktakeErrorProduct(new Error(), changes)).toBeUndefined();
  expect(stocktakeErrorProduct(new Error(), changes.slice(1))).toBe('oil');
});
