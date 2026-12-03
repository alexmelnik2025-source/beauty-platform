import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';
import { reserveOne } from '../src/screens/VisitProductsCard';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

const row: VisitProducts['reservations'][number] = {
  id: 'one',
  productId: 'oil',
  name: 'Olejek',
  quantity: 2,
  status: 'reserved',
  unitPriceGrosze: 2500,
  totalGrosze: 5000,
  photoId: null,
  createdAt: '2026-12-03T10:00:00Z',
};

it('transfers each distinct reservation in full even when rows repeat', () => {
  const rows = moveRows([
    row,
    { ...row },
    { ...row, id: 'two', quantity: 1 },
    { ...row, id: 'three', status: 'expired' },
  ]);
  expect(rows.map((r) => r.id)).toEqual(['one', 'two']);
  expect(productIdsForBooking(rows)).toEqual(['oil', 'oil', 'oil']);
});

it.each(['expired', 'handed'] as const)(
  'does not re-order a piece already marked %s after a lost response',
  async (status) => {
    const api = new ClientApi('', { get: async () => null, set: async () => {} });
    const before: VisitProducts = {
      currency: 'PLN',
      canChange: true,
      available: [],
      reservations: [row],
      totalGrosze: 5000,
    };
    const after = { ...before, reservations: [row, { ...row, id: 'new', quantity: 1, status }] };
    vi.spyOn(api, 'visitProducts').mockResolvedValue(after);
    const post = vi.spyOn(api, 'reserveProduct').mockRejectedValue(new TypeError('offline'));
    const reserve = reserveOne(api, 'visit', 'oil', before);
    await expect(reserve(false)).rejects.toThrow('offline');
    await expect(reserve(true)).resolves.toEqual(after);
    expect(post).toHaveBeenCalledTimes(1);
  },
);
