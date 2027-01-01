import { expect, it } from '@jest/globals';
import { checkoutAmounts } from '../src/checkout';

it('keeps tips out of the service amount, deducts locked tender and counts products once', () => {
  expect(checkoutAmounts(20000, 0, '', 0, 5)).toMatchObject({
    total: 21000,
    tip: 1000,
    net: 20000,
  });
  expect(checkoutAmounts(22000, 3000, '20', 5000, 10)).toMatchObject({
    total: 20000,
    tip: 2000,
    net: 20000,
  });
  expect(checkoutAmounts(20000, 0, '', 0, '12,50')).toMatchObject({ total: 21250, tip: 1250 });
  expect(checkoutAmounts(20000, 0, '', 0, '-1').tip).toBeNull();
  expect(checkoutAmounts(20000, 0, '151', 5000, 0).validDiscount).toBe(false);
});

it('lets a voucher used before pay for the products, never more than the bill', () => {
  expect(checkoutAmounts(8000, 4500, '', 0, 0, 10000)).toMatchObject({
    due: 2500,
    validDiscount: true,
  });
  expect(checkoutAmounts(8000, 0, '', 0, 5, 8000)).toMatchObject({
    due: 0,
    total: 400,
    validDiscount: true,
  });
  expect(checkoutAmounts(8000, 4500, '30', 0, 0, 10000).validDiscount).toBe(false);
  // Bonuses pay only for the service.
  expect(checkoutAmounts(8000, 4500, '10', 8000, 0).validDiscount).toBe(false);
});
