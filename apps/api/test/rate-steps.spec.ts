import { expect, it } from 'vitest';
import { servicePay } from '../src/reports/rate-steps';

it.each([true, false])(
  'matches the example and rounds once for the month (whole month: %s)',
  (wholeMonth) => {
    const steps = [
      { fromGrosze: 0, permille: 450, wholeMonth },
      { fromGrosze: 1300000, permille: 500, wholeMonth },
      { fromGrosze: 1600000, permille: 550, wholeMonth },
    ];
    const exact = servicePay(steps, 0, 1600000);
    expect(exact).toEqual({ permille: 550, commission: wholeMonth ? 880000 : 735000, topUp: 0 });
    let before = 0;
    let sum = 0;
    for (const amount of [1299999, 1, 1, 299998, 1, 23]) {
      const pay = servicePay(steps, before, amount);
      if (amount !== 1 || !wholeMonth) expect(pay.topUp).toBe(0);
      sum += pay.commission;
      before += amount;
      expect(sum).toBe(servicePay(steps, 0, before).commission);
    }
  },
);
