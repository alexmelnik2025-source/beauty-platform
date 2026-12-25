import { expect, it } from '@jest/globals';
import { dayMoney } from '../src/daySummary';

const ilya = {
  id: 'a',
  name: 'Ilya',
  services: [{ id: 'cut', name: 'Cut', quantity: 2, amountGrosze: 34000 }],
  productsQuantity: 2,
  productsGrosze: 7389,
  tipsGrosze: 0,
  totalGrosze: 34000,
  commissionPercent: 50,
  commissionGrosze: 17000,
  productCommissionPercent: 10,
  productCommissionGrosze: 739,
  payoutGrosze: 17739,
};

it('uses credited sales instead of visit receipts and keeps the server rounding', () => {
  expect(dayMoney([ilya])).toMatchObject({
    total: 41389,
    share: 23650,
    payout: 17739,
    visits: 2,
    quantity: 2,
  });
  const nazar = {
    ...ilya,
    id: 'b',
    services: [{ id: 'cut', name: 'Cut', quantity: 1, amountGrosze: 17000 }],
    productsGrosze: 4490,
    commissionGrosze: 8500,
    productCommissionGrosze: 449,
    payoutGrosze: 8949,
    totalGrosze: 28879,
  };
  expect(dayMoney([ilya, nazar])).toMatchObject({
    services: 51000,
    products: 11879,
    total: 62879,
    payout: 26688,
    share: 36191,
  });
});
it('keeps unassigned products with the salon and respects zero commission for a seller without visits', () => {
  const seller = {
    ...ilya,
    services: [],
    totalGrosze: 0,
    commissionGrosze: 0,
    productCommissionPercent: 0,
    productCommissionGrosze: 0,
    payoutGrosze: 0,
  };
  expect(dayMoney([seller], 1000)).toMatchObject({
    visits: 0,
    products: 8389,
    share: 8389,
    payout: 0,
  });
  expect(dayMoney([])).toMatchObject({ total: 0, share: 0, payout: 0 });
});
it('includes only outstanding tips in the payout and keeps the salon share unchanged', () => {
  expect(dayMoney([{ ...ilya, tipsGrosze: 600, payoutGrosze: 18139 }])).toMatchObject({
    dueTips: 400,
    paidTips: 200,
    share: 23650,
    payout: 18139,
  });
});

it('separates the month top-up without adding it to tips or paying it twice', () => {
  expect(
    dayMoney([{ ...ilya, monthTopUpGrosze: 700, commissionGrosze: 17700, payoutGrosze: 18439 }]),
  ).toMatchObject({
    servicePay: 17000,
    monthTopUp: 700,
    dueTips: 0,
    payout: 18439,
    share: 22950,
  });
});
