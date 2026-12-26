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

it.each([true, false])(
  'crosses two gross thresholds on one visit and starts the next month at zero (whole month: %s)',
  (wholeMonth) => {
    const steps = [
      { fromGrosze: 0, permille: 400, wholeMonth },
      { fromGrosze: 10000, permille: 500, wholeMonth },
      { fromGrosze: 14000, permille: 600, wholeMonth },
    ];
    const earlier = [{ gross: 8000, base: 6400 }];
    const visit = [{ gross: 8000, base: 6400 }];
    // Marginal: 1600 × 40% + 3200 × 50% + 1600 × 60%.
    // Whole month: 6400 × 60% plus the extra 20% on the earlier base.
    expect(servicePay(steps, earlier, visit)).toEqual({
      permille: 600,
      commission: wholeMonth ? 5120 : 3200,
      topUp: wholeMonth ? 1280 : 0,
    });
    expect(servicePay(steps, [], visit)).toEqual({ permille: 400, commission: 2560, topUp: 0 });
  },
);
