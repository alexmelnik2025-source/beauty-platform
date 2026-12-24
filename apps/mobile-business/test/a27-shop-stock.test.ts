import { expect, it, vi } from 'vitest';
import { emptyDraft, stockChange, type ShopStock, type StockChange } from '../../shared/shopStock';
import { closedStock, stockPanel } from '../../shared/shopStockPanel';
import { stockWords } from '../../shared/shopStockWords';

const batch = {
  id: 'L1',
  manufacturer: 'Lab',
  code: 'A1',
  quantity: 2,
  held: 1,
  expiresOn: null,
  paoMonths: 6,
  status: 'approved' as const,
};
const stock: ShopStock = {
  version: 'first',
  stockQuantity: 3,
  held: 1,
  free: 2,
  pending: 1,
  canAssign: true,
  lots: [batch],
  priceGrosze: 1999,
  compareAtPriceGrosze: 2200,
};

it.each(Object.values(stockWords))(
  'validates counts, expiry and the regular price in $title',
  (w) => {
    const price = (promotion: string) =>
      stockChange(w, stock, 'promotion', { ...emptyDraft, promotion });
    expect(price('21,05')).toEqual({
      change: { action: 'promotion', priceGrosze: 2105, version: stock.version },
    });
    for (const value of ['0', '', '22', '1.999', '-1'])
      expect(price(value)).toMatchObject({ field: 'promotion' });
    const count = (quantity: string) => stockChange(w, stock, batch, { ...emptyDraft, quantity });
    for (const value of ['', '0', '4', '1.2', '-1'])
      expect(count(value)).toMatchObject({ field: 'quantity' });
    expect(count('3')).toEqual({
      change: { action: 'count', version: stock.version, lotId: 'L1', quantity: 3 },
    });
    const draft = { ...emptyDraft, manufacturer: ' Lab ', code: 'L2', quantity: '1' };
    for (const expiresOn of ['', '2026-02-29', '2027-13-10'])
      expect(stockChange(w, stock, 'add', { ...draft, expiresOn })).toMatchObject({
        field: 'expiresOn',
      });
    expect(stockChange(w, stock, 'add', { ...draft, expiresOn: '2028-02-29' })).toMatchObject({
      change: { manufacturer: 'Lab', paoMonths: null, quantity: 1 },
    });
    expect(stockChange(w, stock, 'add', { ...draft, paoMonths: '3', quantity: '2' })).toMatchObject(
      { field: 'quantity' },
    );
  },
);

it('reads on demand and verifies a lost promotion response without writing twice', async () => {
  let state = closedStock;
  const w = stockWords.pl;
  const request = vi.fn(async (change?: StockChange) => {
    if (change) throw new Error('offline');
    return stock;
  });
  const panel = () =>
    stockPanel(
      state,
      (next) => {
        state = next;
      },
      w,
      String,
      request,
      () => 'offline',
    );
  expect(panel().open).toBe(false);
  expect(request).not.toHaveBeenCalled();
  await panel().toggle();
  const end = panel().rows.find((row) => row.label === w.end)!;
  await end.action!();
  expect(request).toHaveBeenLastCalledWith({
    action: 'promotion',
    priceGrosze: null,
    version: stock.version,
  });
  expect(state.error).toContain(w.reload);
  expect(panel().rows).toEqual([]);
  await panel().retry();
  expect(request.mock.calls.filter(([change]) => change)).toHaveLength(1);
  expect(state.stock).toEqual(stock);
});
