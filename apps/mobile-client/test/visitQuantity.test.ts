import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { quantityChange, removeReservations, visitRows } from '../src/visitQuantity';

const api = () => new ClientApi('', { get: async () => null, set: async () => {} });
function row(id: string, quantity = 1, status: 'reserved' | 'handed' = 'reserved') {
  return {
    id,
    productId: 'clay',
    quantity,
    status,
    name: 'Clay',
    unitPriceGrosze: 2500,
    totalGrosze: 2500 * quantity,
    photoId: null,
    createdAt: '',
  };
}
function list(...reservations: VisitProducts['reservations']): VisitProducts {
  return {
    reservations,
    currency: 'PLN',
    totalGrosze: reservations.reduce((sum, r) => sum + r.totalGrosze, 0),
    canChange: true,
    available: [
      { id: 'clay', name: 'Clay', priceGrosze: 2500, brand: null, photoId: null, available: true },
    ],
  };
}

it('groups only matching products, prices and states and shows partial cancellation', async () => {
  const client = api();
  const other = [
    row('paid', 1, 'handed'),
    { ...row('different'), unitPriceGrosze: 2000, totalGrosze: 2000 },
    { ...row('oil'), productId: 'oil' },
  ];
  const before = list(row('a'), row('b'), ...other);
  const groups = visitRows(before.reservations);
  expect(groups).toHaveLength(4);
  expect(groups[0]).toMatchObject({ quantity: 2, totalGrosze: 5000, ids: ['a', 'b'] });
  const left = list(row('b'), ...other);
  const del = vi
    .spyOn(client, 'unreserveProduct')
    .mockResolvedValueOnce(left)
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(list(...other));
  const update = vi.fn();
  await expect(removeReservations(client, 'visit', before, groups[0]!.ids, update)).rejects.toThrow(
    'offline',
  );
  expect(update).toHaveBeenLastCalledWith(left);
  await removeReservations(client, 'visit', left, groups[0]!.ids, update);
  expect(del.mock.calls.map((c) => c[1])).toEqual(['a', 'b', 'b']);
});

it('removes just one reserved piece after sellout and never repeats a confirmed delete', async () => {
  const client = api();
  const paid = row('paid', 1, 'handed');
  const before = list(paid, row('old', 2), row('a'), row('b'));
  before.available[0]!.available = false;
  const after = list(paid, row('old', 2), row('b'));
  const del = vi.spyOn(client, 'unreserveProduct').mockRejectedValue(Error('offline'));
  const change = quantityChange(before, 'clay', -1);
  await expect(change.run(client, 'visit', before)).rejects.toThrow('offline');
  expect(del).toHaveBeenCalledWith('visit', 'a');
  expect(await change.run(client, 'visit', after)).toBe(after);
  await quantityChange(list(paid), 'clay', -1).run(client, 'visit', list(paid));
  expect(del).toHaveBeenCalledTimes(1);
});

it('retains a legacy reservation when stock is insufficient and resumes a lost replacement', async () => {
  const client = api();
  const before = list(row('old', 3));
  const replacement = row('new', 2);
  const both = list(row('old', 3), replacement);
  const post = vi.spyOn(client, 'reserveProduct').mockRejectedValue(Error('offline'));
  const del = vi.spyOn(client, 'unreserveProduct').mockResolvedValue(list(replacement));
  const change = quantityChange(before, 'clay', -1);
  before.available[0]!.available = false;
  await expect(change.run(client, 'visit', before)).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
  expect(post).not.toHaveBeenCalled();
  before.available[0]!.available = true;
  await expect(change.run(client, 'visit', before)).rejects.toThrow('offline');
  expect(del).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith('visit', 'clay', 2);
  expect(await change.run(client, 'visit', both)).toEqual(list(replacement));
  expect(post).toHaveBeenCalledTimes(1);
  expect(del).toHaveBeenCalledWith('visit', 'old');
});

it('waits for the initial POST when a retry sees no new row yet', async () => {
  vi.useFakeTimers();
  try {
    const client = api();
    let finish!: (value: VisitProducts) => void;
    const post = vi.spyOn(client, 'reserveProduct').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const change = quantityChange(list(), 'clay', 1);
    const timeout = expect(change.run(client, 'visit', list())).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(30001);
    await timeout;
    const retry = change.run(client, 'visit', list());
    finish(list(row('late')));
    expect(await retry).toEqual(list(row('late')));
    expect(post).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([true, false])(
  'reconciles legacy cancellation before rollback (committed: %s)',
  async (committed) => {
    const client = api();
    const original = row('original', 3);
    const replacement = row('new', 2);
    const both = list(original, replacement);
    vi.spyOn(client, 'reserveProduct').mockResolvedValue(both);
    vi.spyOn(client, 'visitProducts').mockResolvedValue(committed ? list(replacement) : both);
    const del = vi
      .spyOn(client, 'unreserveProduct')
      .mockRejectedValueOnce(Error('lost'))
      .mockResolvedValueOnce(list(original));
    const result = quantityChange(list(original), 'clay', -1).run(client, 'visit', list(original));
    if (committed) await expect(result).resolves.toEqual(list(replacement));
    else await expect(result).rejects.toThrow('lost');
    expect(del.mock.calls.map((c) => c[1])).toEqual(committed ? ['original'] : ['original', 'new']);
  },
);
