import { expect, it } from 'vitest';
import type { AppointmentDetail, VisitCoupons } from '../src/api';
import { visitPrimaryAction } from '../src/screens/visitPrimaryAction';
import { cancelRequiresOwner } from '../src/visitCancelRule';
import { hasCoupons, mayUseCoupons } from '../src/visitCoupons';

const start = '2026-03-28T18:00:00+01:00';
const now = Date.parse(start);
const visit = { status: 'confirmed', start, priceGrosze: 0, paidAt: null } as const;

it('requires a customer id before offering loyalty discounts', () => {
  for (const customer of [undefined, {}, { id: '' }]) {
    expect(mayUseCoupons({ ...visit, customer } as AppointmentDetail, true)).toBe(false);
  }
});

it('does not show an empty coupon card for an omitted tier', () => {
  expect(hasCoupons({ applied: [], available: [] } as unknown as VisitCoupons)).toBe(false);
});

it.each([
  {},
  { tier: null, applied: [null], available: [] },
  { tier: {}, available: [] },
  { tier: null, applied: [], available: 'broken' },
])('rejects unusable lists during loading so the card can retry (%j)', (data) => {
  expect(() => hasCoupons(data as unknown as VisitCoupons)).toThrow();
});

it.each(['confirmed', 'completed'] as const)(
  'requires a valid price and explicit unpaid state for %s checkout',
  (status) => {
    const detail = { ...visit, status };
    expect(visitPrimaryAction(detail, true, now)).toBe('payment');
    for (const patch of [
      { paidAt: start },
      { paidAt: undefined },
      { priceGrosze: undefined },
      { priceGrosze: -1 },
      { priceGrosze: 0.5 },
    ]) {
      expect(
        visitPrimaryAction({ ...detail, ...patch } as AppointmentDetail, true, now),
      ).toBeNull();
    }
  },
);

it('does not assume a confirmed visit has started on an invalid timestamp', () => {
  expect(visitPrimaryAction({ ...visit, start: '' }, true, now)).toBeNull();
  expect(visitPrimaryAction(visit, true, NaN)).toBeNull();
  expect(visitPrimaryAction(visit, true, now - 1)).toBe('upcoming');
  expect(visitPrimaryAction({ ...visit, priceGrosze: null }, true, now)).toBe('arrival');
});

it('does not grant staff cancellation when the deadline cannot be determined', () => {
  expect(cancelRequiresOwner(NaN, 'staff', now)).toBe(true);
  expect(cancelRequiresOwner(now, 'manager', NaN)).toBe(true);
  expect(cancelRequiresOwner(NaN, 'owner', now)).toBe(false);
});

it('counts twelve elapsed hours across the Warsaw spring change', () => {
  const deadline = Date.parse('2026-03-29T07:00:00+02:00');
  expect(cancelRequiresOwner(now, 'manager', deadline - 1)).toBe(false);
  expect(cancelRequiresOwner(now, 'manager', deadline)).toBe(true);
});
