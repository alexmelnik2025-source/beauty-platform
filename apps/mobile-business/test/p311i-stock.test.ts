import { expect, it } from 'vitest';
import type { Product, ProductList } from '../src/api';
import { pl } from '../src/locales/pl';
import {
  hasSaleStock,
  needsReorder,
  orderText,
  saleStockNote,
  toOrderNames,
  visitSaleProducts,
  visitStockLabel,
} from '../src/stock';

const words = { left: '{n} left', none: 'none', held: 'held' };

it.each([0, -1])(
  'never creates a saleable piece from %i stock and a negative reservation',
  (stockQuantity) => {
    expect(hasSaleStock(stockQuantity, -2)).toBe(false);
    expect(saleStockNote({ stockQuantity, reserved: -2, effectiveLowStockAt: null }, words)).toBe(
      'none',
    );
  },
);

it('does not inflate the free count in either sale label', () => {
  const row = { stockQuantity: 2, reserved: -1, lowStock: false, effectiveLowStockAt: null };
  expect(visitStockLabel(row, pl.products)).toBe('zostało 2 szt.');
  expect(saleStockNote(row, words)).toBe('2 left');
});

it('includes a deficit in the same reorder filter as zero', () => {
  const product = { active: true, lowStock: false, stockQuantity: -1 };
  expect(needsReorder(product)).toBe(true);
  expect(needsReorder({ ...product, active: false })).toBe(false);
  expect(needsReorder({ ...product, stockQuantity: null })).toBe(false);
});

it('keeps valid products and reservations when rows are missing', () => {
  const product = { id: 'a', active: true, stockQuantity: 1 };
  const list = {
    products: [null, product, { ...product, id: 'b' }],
    reserved: [null, { productId: 'a', quantity: 1 }, { productId: 'b', quantity: -1 }],
  } as unknown as ProductList;
  expect(visitSaleProducts(list).map(({ id, reserved }) => [id, reserved])).toEqual([
    ['a', 1],
    ['b', 0],
  ]);
});

const item = { id: 'a', name: 'Wax', stockQuantity: 0, effectiveLowStockAt: null } as Product;

it('lists a product with an omitted supplier in the plain reorder list', () => {
  expect(toOrderNames([item], () => 'none', 'other')).toBe('Wax (none)');
});

it('can prepare an order when the supplier field is missing', () => {
  expect(
    orderText([item], new Map(), { title: 'Order', noSupplier: 'other', pieces: '{n} pcs' }),
  ).toBe('Order:\n- Wax — 1 pcs');
});
