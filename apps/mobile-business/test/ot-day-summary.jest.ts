import { expect, it } from '@jest/globals';
import type { DaySummary } from '../src/api';
import { salonShare, staffPayments } from '../src/daySummary';

const person = {
  id: 'a',
  name: 'Anna',
  services: [],
  productsQuantity: 0,
  productsGrosze: 0,
  tipsGrosze: 300,
  totalGrosze: 6000,
  commissionPercent: 40,
  commissionGrosze: 2400,
  productCommissionPercent: 0,
  productCommissionGrosze: 0,
  payoutGrosze: 2700,
};
const report: DaySummary = {
  date: '2026-12-08',
  scope: 'location',
  staff: [person, { ...person, id: 'b', totalGrosze: 4000 }],
  payments: [{ method: 'cash', amountGrosze: 10000 }],
  totalGrosze: 10000,
  ownerShareGrosze: 6000,
};

it('attributes a single receipt method using each specialist’s own receipts', () => {
  expect(report.staff.map((p) => staffPayments(report, p))).toEqual([
    [{ method: 'cash', amountGrosze: 6000 }],
    [{ method: 'cash', amountGrosze: 4000 }],
  ]);
});

it('keeps mixed salon tenders out of staff cards unless all belong to one person', () => {
  const payments: DaySummary['payments'] = [
    { method: 'cash', amountGrosze: 3000 },
    { method: 'card', amountGrosze: 3000 },
  ];
  expect(staffPayments({ ...report, payments }, person)).toEqual([]);
  expect(staffPayments(report, { ...person, payments })).toEqual(payments);
  expect(staffPayments({ ...report, payments, staff: [person] }, person)).toEqual(payments);
});

it('shows the returned salon share, including zero, only in a location summary', () => {
  expect(salonShare(report)).toBe(6000);
  expect(salonShare({ ...report, ownerShareGrosze: 0 })).toBe(0);
  expect(salonShare({ ...report, scope: 'own', ownerShareGrosze: null })).toBeNull();
  expect(salonShare({ ...report, scope: 'own' })).toBeNull();
});
