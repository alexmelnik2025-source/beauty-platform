import { describe, expect, it } from 'vitest';
import type { Product } from '../src/api';
import { pl } from '../src/locales/pl';
import { visitSaleProducts, visitStockLabel } from '../src/stock';

describe('stock in the visit product picker', () => {
  it('matches reservations by product ID and shows the free pieces left', () => {
    const product = { id: 'pomade', stockQuantity: 3, active: true, lowStock: false } as Product;
    const rows = visitSaleProducts({
      products: [product, { ...product, id: 'wax' }, { ...product, id: 'old', active: false }],
      sold30Days: [],
      reserved: [{ productId: 'wax', quantity: 1 }],
    });
    expect(rows.map((row) => [row.id, visitStockLabel(row, pl.products)])).toEqual([
      ['pomade', 'zostało 3 szt.'],
      ['wax', 'zostało 2 szt. · odłożone dla klientów: 1'],
    ]);
  });

  it.each([
    [2, 2, true, 'odłożone dla klientów: 2 · Kończy się'],
    [2, 3, false, 'odłożone dla klientów: 3'],
    [0, 0, true, 'Brak w magazynie'],
    [null, 2, false, ''],
  ] as const)('labels %s in stock with %s held', (stockQuantity, reserved, lowStock, expected) => {
    expect(visitStockLabel({ stockQuantity, reserved, lowStock }, pl.products)).toBe(expected);
  });
});
