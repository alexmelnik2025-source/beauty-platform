import { expect, it, jest } from '@jest/globals';
import type { Product } from '../src/api';
import { filterProducts } from '../src/screens/ProductListSection';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const products: Product[] = Array.from({ length: 600 }, (_, i) => ({
  id: String(i),
  name: 'London Grooming Oil ' + i,
  barcode: String(5900000000000 + i),
  active: i % 3 !== 0,
  priceGrosze: 2500,
  stockQuantity: i % 5,
  lowStockAt: 1,
  effectiveLowStockAt: 1,
  lowStock: i % 5 === 1,
  purchasePriceGrosze: null,
  supplier: null,
  inSalonShop: true,
  inMarketplace: false,
  catalogProductId: 'card-' + i,
}));

it('reuses the full catalogue and searches late rows by partial name and grouped barcode', () => {
  expect(filterProducts(products, '', 'all', [])).toBe(products);
  expect(filterProducts(products, '  OiL 599 ', 'all', [])).toEqual([products[599]]);
  expect(filterProducts(products, '590-0000 000599', 'active', [])).toEqual([products[599]]);
  expect(filterProducts(products, 'missing', 'all', [])).toEqual([]);
});

it('combines stock filters with search and keeps ongoing edits in catalogue order', () => {
  const ids = (rows: Product[]) => rows.map((row) => row.id);
  expect(ids(filterProducts(products, 'Oil 59', 'active', []))).toEqual([
    '59',
    '590',
    '592',
    '593',
    '595',
    '596',
    '598',
    '599',
  ]);
  expect(ids(filterProducts(products, 'oil 59', 'low', ['3', '595', null]))).toEqual([
    '3',
    '590',
    '595',
    '596',
  ]);
  expect(ids(filterProducts(products, 'missing', 'active', ['3', '5']))).toEqual(['3', '5']);
});
