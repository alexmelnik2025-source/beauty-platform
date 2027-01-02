import { expect, it } from 'vitest';
import { commissionSummary, parseSteps, sameRule, stepExample } from '../src/commissions';
import type { RateRule } from '../src/rateStepsApi';

it('keeps a zero settlement across rate changes and adds tips beyond the signed 32-bit limit', () => {
  const visit = {
    completed: 1,
    paid: 1,
    noShow: 0,
    cancelledByClient: 0,
    cancelledBySalon: 0,
  };
  const zero = { id: 'a', displayName: 'Anna' };
  const large = { id: 'b', displayName: 'Ben' };
  expect(
    commissionSummary(
      [
        { ...visit, ...zero, revenueGrosze: 0, commissionPercent: null, commissionGrosze: 0 },
        {
          ...visit,
          ...large,
          revenueGrosze: 2_147_483_647,
          commissionPercent: 100,
          commissionGrosze: 2_147_483_647,
        },
      ],
      [{ ...large, visits: 1, tipsGrosze: 1 }],
    ),
  ).toEqual({
    rows: [
      { ...zero, percent: null, commission: 0, tips: 0 },
      { ...large, percent: 100, commission: 2_147_483_647, tips: 1 },
    ],
    total: 2_147_483_647,
    payout: 2_147_483_648,
  });
});

it('rounds the maximum threshold payout in both modes and rejects one grosz more', () => {
  const first = { from: '0,00', percent: '49,9' };
  const { steps } = parseSteps([first, { from: '21 474 836,47', percent: '50' }]);
  expect(steps).toBeDefined();
  // The two unrounded payouts end in 0.853 and 0.5 grosze respectively.
  expect(stepExample({ steps: steps!, wholeMonth: false })).toEqual({
    amount: 2_147_483_647,
    pay: 1_071_594_340,
  });
  expect(stepExample({ steps: steps!, wholeMonth: true })).toEqual({
    amount: 2_147_483_647,
    pay: 1_073_741_824,
  });
  expect(parseSteps([first, { from: '21 474 836,48', percent: '50' }])).toEqual({
    error: { index: 1, field: 'from' },
  });
});

it.each(['1000.10', '1000.09'])(
  'rejects an overlapping middle threshold of %s before a valid final step',
  (from) => {
    expect(
      parseSteps([
        { from: '0', percent: '0' },
        { from: '1 000,1', percent: '10' },
        { from, percent: '20' },
        { from: '2000', percent: '30' },
      ]),
    ).toEqual({ error: { index: 2, field: 'from' } });
  },
);

it('never matches an unknown rule to a zero rate, an unset rate or a stepped plan', () => {
  const unknownRule = { fixedGrosze: 0 } as unknown as RateRule;
  const rules: RateRule[] = [
    { commissionPercent: null },
    { commissionPercent: 0 },
    { productCommissionPercent: 0 },
    {
      ratePlan: {
        wholeMonth: false,
        steps: [
          { fromGrosze: 0, percent: 0 },
          { fromGrosze: 1, percent: 10 },
        ],
      },
    },
  ];
  for (const rule of rules) {
    expect(sameRule(rule, unknownRule)).toBe(false);
    expect(sameRule(unknownRule, rule)).toBe(false);
  }
});
