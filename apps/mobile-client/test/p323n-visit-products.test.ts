import { expect, it, vi } from 'vitest';
import type { VisitProducts } from '../src/api';
import { missingProducts } from '../src/bookedVisit';
import { changeQuantity, refreshSelection, remaining } from '../src/bookingProducts';
import { quantityChange, removeReservations } from '../src/visitQuantity';

const wax = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 2500,
  available: true,
  category: null,
  catalogProductId: null,
  description: null,
};

it.each([0, -1, 1.5, NaN])(
  'blocks additions and drops stale selections for stock %s',
  (stockQuantity) => {
    const product = { ...wax, stockQuantity };
    const items = { currency: 'PLN', previous: [wax], other: [] };
    const current = { items, ids: ['wax', 'wax'], personalIds: ['wax'], removed: [] };
    expect(remaining(product)).toBe(0);
    expect(changeQuantity([], product, 1)).toEqual([]);
    expect(refreshSelection(current, { ...items, previous: [product] })).toMatchObject({
      ids: [],
      personalIds: [],
      removed: ['Wax × 2'],
    });
  },
);

it('allows the last piece and permits removal after sellout', () => {
  const last = { ...wax, stockQuantity: 1 };
  const ids = changeQuantity([], last, 1);
  expect(ids).toEqual(['wax']);
  expect(changeQuantity(ids, last, 1)).toEqual(ids);
  expect(changeQuantity(ids, { ...last, stockQuantity: 0 }, -1)).toEqual([]);
});

function row(
  id: string,
  quantity = 1,
  status: VisitProducts['reservations'][number]['status'] = 'reserved',
) {
  return {
    id,
    quantity,
    status,
    productId: wax.id,
    name: wax.name,
    unitPriceGrosze: 2500,
    totalGrosze: quantity * 2500,
    photoId: null,
    createdAt: '',
  };
}

function list(...reservations: VisitProducts['reservations']): VisitProducts {
  return {
    currency: 'PLN',
    reservations,
    canChange: true,
    available: [wax],
    totalGrosze: reservations.reduce((sum, r) => sum + r.totalGrosze, 0),
  };
}

function client() {
  return {
    visitProducts: vi.fn(async () => list()),
    reserveProduct: vi.fn(async () => list()),
    unreserveProduct: vi.fn(async () => list()),
  };
}

it('counts only whole reserved or handed pieces against the original selection', () => {
  const data = list(
    row('a'),
    row('b', 1, 'handed'),
    row('c', 1, 'cancelled'),
    row('d', 1, 'expired'),
    row('zero', 0),
    row('partial', 0.5),
    { ...row('deleted'), productId: null },
  );
  expect(missingProducts(['wax', 'wax', 'wax'], data)).toEqual(new Map([['wax', 1]]));
});

it('stops group removal when the visit closes and sends nothing on retry', async () => {
  const api = client();
  const closed = { ...list(row('b')), canChange: false, available: [] };
  api.unreserveProduct.mockResolvedValue(closed);
  const update = vi.fn();
  const remove = (data: VisitProducts) =>
    removeReservations(api, 'visit', data, ['a', 'b'], update);
  expect(await remove(list(row('a'), row('b')))).toBe(closed);
  expect(await remove(closed)).toBe(closed);
  expect(api.unreserveProduct).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledExactlyOnceWith(closed);
});

it('does not delete the original when the replacement response closes the visit', async () => {
  const api = client();
  const before = list(row('old', 2));
  const closed = { ...list(row('old', 2), row('new')), canChange: false, available: [] };
  api.reserveProduct.mockResolvedValue(closed);
  expect(await quantityChange(before, 'wax', -1).run(api, 'visit', before)).toBe(closed);
  expect(api.unreserveProduct).not.toHaveBeenCalled();
});

it.each(['cancelled', 'expired'] as const)(
  'does not confirm an addition from a %s row',
  async (status) => {
    const api = client();
    const change = quantityChange(list(), 'wax', 1);
    const inactive = list(row('new', 1, status));
    api.reserveProduct.mockResolvedValue(inactive);
    expect(change.done(inactive)).toBe(false);
    await expect(change.run(api, 'visit', list())).rejects.toThrow();
  },
);

it('rejects a partial response before replacing a multi-piece reservation', async () => {
  const api = client();
  const before = list(row('old', 2));
  api.reserveProduct.mockResolvedValue(list(row('old', 2), row('')));
  await expect(quantityChange(before, 'wax', -1).run(api, 'visit', before)).rejects.toThrow();
  expect(api.unreserveProduct).not.toHaveBeenCalled();
});

it('skips rollback if the visit closed while checking a lost delete response', async () => {
  const api = client();
  const before = list(row('old', 2));
  const both = list(row('old', 2), row('new'));
  api.reserveProduct.mockResolvedValue(both);
  api.unreserveProduct.mockRejectedValue(Error('offline'));
  api.visitProducts.mockResolvedValue({ ...both, canChange: false, available: [] });
  await expect(quantityChange(before, 'wax', -1).run(api, 'visit', before)).rejects.toThrow(
    'offline',
  );
  expect(api.unreserveProduct).toHaveBeenCalledTimes(1);
});

it('does not send a negative replacement for a zero quantity', async () => {
  const api = client();
  const before = list(row('empty', 0));
  await quantityChange(before, 'wax', -1).run(api, 'visit', before);
  expect(api.reserveProduct).not.toHaveBeenCalled();
  expect(api.unreserveProduct).not.toHaveBeenCalled();
});
