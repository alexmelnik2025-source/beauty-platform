import { expect, it } from 'vitest';
import type { ProductList } from '../src/api';
import {
  hasSaleStock,
  orderQuantity,
  orderText,
  saleStockNote,
  toOrderNames,
  visitSaleProducts,
} from '../src/stock';

it.each([
  { sold: 12, expected: 12 },
  { sold: 0, expected: 6 },
])('does not add a stock deficit to the reorder target after $sold sales', ({ sold, expected }) => {
  expect(orderQuantity({ stockQuantity: -7, effectiveLowStockAt: 5 }, sold)).toBe(expected);
});

it.each([
  { reserved: 99_999, allowed: true, note: '1 left' },
  { reserved: 100_000, allowed: false, note: 'held' },
  { reserved: 100_001, allowed: false, note: 'held' },
])(
  'checks the last saleable piece at maximum stock with $reserved reserved',
  ({ reserved, allowed, note }) => {
    const item = { stockQuantity: 100_000, reserved, effectiveLowStockAt: null };
    expect(hasSaleStock(item.stockQuantity, reserved)).toBe(allowed);
    expect(saleStockNote(item, { left: '{n} left', none: 'none', held: 'held' })).toBe(note);
  },
);

it('does not turn orphaned reservations into products in an empty warehouse', () => {
  const rows = visitSaleProducts({
    products: [],
    sold30Days: [],
    reserved: [{ productId: 'wax', quantity: 3 }],
  });
  expect(rows).toEqual([]);
  expect(toOrderNames(rows, () => 'none', 'other')).toBe('');
});

it('keeps a valid reservation when an incomplete row follows it', () => {
  const list = {
    products: [{ id: 'wax', active: true, stockQuantity: 2 }],
    reserved: [{ productId: 'wax', quantity: 2 }, { productId: 'wax' }],
  } as ProductList;
  expect(
    visitSaleProducts(list).map((row) => [
      row.id,
      row.reserved,
      hasSaleStock(row.stockQuantity, row.reserved),
    ]),
  ).toEqual([['wax', 2, false]]);
});

it('uses the threshold for a product missing from an otherwise populated sales report', () => {
  const items = [
    { id: 'wax', name: 'Wax', supplier: null, stockQuantity: 2, effectiveLowStockAt: 5 },
    { id: 'oil', name: 'Oil', supplier: null, stockQuantity: 1, effectiveLowStockAt: null },
  ];
  expect(
    orderText(items, new Map([['oil', 100_000]]), {
      title: 'Order',
      noSupplier: 'other',
      pieces: '{n} pcs',
    }),
  ).toBe('Order:\n- Wax — 4 pcs\n- Oil — 99999 pcs');
});
