import { expect, it, vi } from 'vitest';
import type { ClientAppointment, VisitProducts } from '../src/api';
import { visitDue } from '../src/visitDue';
import { quantityChange, visitRows } from '../src/visitQuantity';

function reservation(
  id: string,
  quantity: number,
  createdAt: string,
): VisitProducts['reservations'][number] {
  return {
    id,
    quantity,
    createdAt,
    productId: 'wax',
    name: 'Wax',
    status: 'reserved',
    unitPriceGrosze: 3,
    totalGrosze: 3 * quantity,
    photoId: null,
  };
}

it.each([
  ['', 'invalid'],
  ['2027-01-31T23:59:59+01:00', '2027-02-01T00:00:00+01:00'],
  ['2027-12-31T23:59:59+01:00', '2028-01-01T00:00:00+01:00'],
])('combines reservations dated "%s" and "%s" without losing a single unit', (first, second) => {
  const rows = visitRows([
    reservation('bulk', 1_000_000_000, first),
    reservation('single', 1, second),
  ]);
  expect(rows).toMatchObject([
    { ids: ['bulk', 'single'], quantity: 1_000_000_001, totalGrosze: 3_000_000_003 },
  ]);
});

it('skips zero units and removes only the single unit even with an invalid date', async () => {
  const remaining: VisitProducts = {
    currency: 'PLN',
    canChange: true,
    available: [],
    totalGrosze: 0,
    reservations: [],
  };
  const before = {
    ...remaining,
    totalGrosze: 3,
    // The server never holds zero units, so its answers must not contain such a row.
    reservations: [reservation('empty', 0, ''), reservation('single', 1, 'invalid')],
  };
  const api = {
    visitProducts: vi.fn(),
    reserveProduct: vi.fn(),
    unreserveProduct: vi.fn().mockResolvedValue(remaining),
  };
  const change = quantityChange(before, 'wax', -1);
  expect(change.done(before)).toBe(false);
  const after = await change.run(api, 'visit', before);
  expect(change.done(after)).toBe(true);
  await quantityChange(after, 'wax', -1).run(api, 'visit', after);
  expect(api.unreserveProduct.mock.calls).toEqual([['visit', 'single']]);
  expect(api.reserveProduct).not.toHaveBeenCalled();
});

it.each([
  [0, 0],
  [1, 0],
  [2, 1],
  [2_000_000_000, 1_999_999_999],
])(
  'keeps the exact balance for %i grosze of products when deductions exceed the service by one',
  (products, expected) => {
    const visit = {
      service: { priceGrosze: 2_000_000_000 } as ClientAppointment['service'],
      discountGrosze: 1_000_000_000,
      reservedBonusGrosze: 999_999_999,
      paidBonusGrosze: 2,
    };
    expect(visitDue(visit, products)).toBe(expected);
  },
);
