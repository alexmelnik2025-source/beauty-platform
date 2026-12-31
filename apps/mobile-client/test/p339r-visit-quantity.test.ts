import { expect, it, vi } from 'vitest';
import type { VisitProducts } from '../src/api';
import { quantityChange, visitRows } from '../src/visitQuantity';

type Row = VisitProducts['reservations'][number];
function row(id: string, quantity = 1): Row {
  return {
    id,
    quantity,
    productId: 'wax',
    name: 'Wax',
    status: 'reserved',
    unitPriceGrosze: 100,
    totalGrosze: quantity * 100,
    photoId: null,
    createdAt: '',
  };
}
function list(...reservations: Row[]): VisitProducts {
  return {
    reservations,
    currency: 'PLN',
    totalGrosze: reservations.reduce((sum, r) => sum + r.totalGrosze, 0),
    canChange: true,
    available: [
      { id: 'wax', name: 'Wax', brand: null, photoId: null, priceGrosze: 100, available: true },
    ],
  };
}
function client() {
  return {
    visitProducts: vi.fn(async () => list()),
    reserveProduct: vi.fn(async () => list()),
    unreserveProduct: vi.fn(async () => list()),
  };
}

it.each([0, 0.5, -1, NaN])(
  'excludes quantity %s from counts, amounts and cancellation IDs',
  async (quantity) => {
    const bad = row('bad', quantity);
    expect(visitRows([bad, row('ok')])).toEqual([
      expect.objectContaining({ quantity: 1, totalGrosze: 100, ids: ['ok'] }),
    ]);
    const api = client();
    const before = list(bad);
    await quantityChange(before, 'wax', -1).run(api, 'visit', before);
    expect(api.reserveProduct).not.toHaveBeenCalled();
    expect(api.unreserveProduct).not.toHaveBeenCalled();
  },
);

it('keeps complete rows when the list contains missing entries or amounts', () => {
  expect(visitRows([])).toEqual([]);
  const rows = [null, row(' '), { ...row('partial'), totalGrosze: undefined }, row('ok')] as Row[];
  expect(visitRows(rows)).toEqual([expect.objectContaining({ ids: ['ok'], totalGrosze: 100 })]);
});

it.each([{ id: '   ' }, { name: undefined }, { totalGrosze: undefined }])(
  'keeps the original when the replacement is incomplete (%j)',
  async (fields) => {
    const api = client();
    const old = row('old', 2);
    const before = list(old);
    api.reserveProduct.mockResolvedValue(list(old, { ...row('new'), ...fields } as Row));
    await expect(quantityChange(before, 'wax', -1).run(api, 'visit', before)).rejects.toThrow();
    expect(api.unreserveProduct).not.toHaveBeenCalled();
  },
);

it('joins two taps while the response is pending and recognises the late result', async () => {
  const api = client();
  const before = list();
  const after = list(row('new'));
  let finish!: (data: VisitProducts) => void;
  api.reserveProduct.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const change = quantityChange(before, 'wax', 1);
  const run = () => change.run(api, 'visit', before);
  const pending = Promise.all([run(), run()]);
  finish(after);
  expect(await pending).toEqual([after, after]);
  expect(await change.run(api, 'visit', after)).toBe(after);
  expect(api.reserveProduct).toHaveBeenCalledTimes(1);
});

it('does not delete the original when the replacement response lacks the product list', async () => {
  const api = client();
  const old = row('old', 2);
  const before = list(old);
  const partial = list(old, row('new'));
  Reflect.deleteProperty(partial, 'available');
  api.reserveProduct.mockResolvedValue(partial);
  await expect(quantityChange(before, 'wax', -1).run(api, 'visit', before)).rejects.toThrow();
  expect(api.unreserveProduct).not.toHaveBeenCalled();
});
