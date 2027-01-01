import { expect, it, vi } from 'vitest';
import type { BusinessApi, DaySummary } from '../src/api';
import { olderReport, readDayReport } from '../src/dayReport';
import { dayMoney } from '../src/daySummary';

const date = '2027-01-01';
const salon = { orgId: 'org', locationId: 'loc', role: 'manager', currency: 'PLN' };
const empty: DaySummary = {
  date,
  scope: 'location',
  staff: [],
  totalGrosze: 0,
  ownerShareGrosze: 0,
  payments: [],
};

it('keeps a counter refund separate from services even when they cancel to the last grosz', () => {
  const day: DaySummary = {
    ...empty,
    staff: [
      {
        id: 'a',
        name: 'Anna',
        services: [{ id: 's', name: 'Cut', quantity: 1, amountGrosze: 12_345 }],
        productsGrosze: 0,
        productsQuantity: 0,
        totalGrosze: 12_345,
        commissionPercent: 40,
        commissionGrosze: 4_938,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 101,
        payoutGrosze: 5_039,
      },
    ],
    unassignedProductsGrosze: -12_345,
    payments: [
      { method: 'cash', amountGrosze: 12_345 },
      { method: 'card', amountGrosze: -12_345 },
    ],
    ownerShareGrosze: -4_938,
  };
  expect(dayMoney(day.staff, day.unassignedProductsGrosze)).toMatchObject({
    visits: 1,
    services: 12_345,
    products: -12_345,
    dueTips: 101,
    total: 101,
    share: -4_938,
  });
  expect(olderReport(day, null, 'PLN')).toMatchObject({
    revenueGrosze: 0,
    services: 1,
    commissionGrosze: 4_938,
    payments: day.payments,
    staff: [{ revenueGrosze: 12_345, payoutGrosze: 5_039 }],
    sale: { revenueGrosze: -12_345, quantity: null },
  });
});

it('keeps a one-grosz difference between a large sale and a large return', () => {
  const seller = (id: string, amount: number) => ({
    id,
    name: id,
    services: [],
    productsGrosze: amount,
    productsQuantity: Math.sign(amount),
    totalGrosze: amount,
    tipsGrosze: 0,
    commissionPercent: null,
    commissionGrosze: 0,
    productCommissionPercent: 0,
    productCommissionGrosze: 0,
    payoutGrosze: 0,
  });
  const staff = [seller('A', 4_294_967_297), seller('B', -4_294_967_296)];
  expect(dayMoney(staff)).toMatchObject({ products: 1, quantity: 0, total: 1, share: 1 });
  const report = olderReport(
    {
      ...empty,
      staff,
      totalGrosze: 1,
      ownerShareGrosze: 1,
      payments: [{ method: 'card', amountGrosze: 1 }],
    },
    null,
    'PLN',
  );
  expect(report.revenueGrosze).toBe(1);
  expect(report.staff.map((person) => person.revenueGrosze)).toEqual([
    4_294_967_297, -4_294_967_296,
  ]);
});

it.each([1, -1])('checks the safe integer boundary on signed payments (sign %i)', async (sign) => {
  const report = (amountGrosze: number) => ({
    ...olderReport(empty, null, 'PLN'),
    revenueGrosze: 0,
    payments: [
      { method: 'cash', amountGrosze: -sign * Number.MAX_SAFE_INTEGER },
      { method: 'card', amountGrosze },
    ],
  });
  const safe = report(sign * Number.MAX_SAFE_INTEGER);
  const authed = vi
    .fn()
    .mockResolvedValueOnce(safe)
    .mockResolvedValueOnce(report(sign * (Number.MAX_SAFE_INTEGER + 1)));
  const api = { authed } as unknown as BusinessApi;
  await expect(readDayReport(api, salon, date)).resolves.toEqual(safe);
  await expect(readDayReport(api, salon, date)).rejects.toMatchObject({ status: 502 });
  expect(authed).toHaveBeenCalledTimes(2);
});
