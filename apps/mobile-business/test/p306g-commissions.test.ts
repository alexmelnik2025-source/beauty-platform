import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { commissionSummary, percentText, stepExample } from '../src/commissions';
import { readRates, saveRates, shareRate } from '../src/rateStepsApi';

it('keeps the rounded payout and tips when no single percent describes the period', () => {
  const person = { id: 'a', displayName: 'Anna' };
  const result = commissionSummary(
    [
      {
        ...person,
        paid: 1,
        completed: 1,
        revenueGrosze: 101,
        noShow: 0,
        cancelledByClient: 0,
        cancelledBySalon: 0,
        commissionPercent: null,
        commissionGrosze: 46,
      },
    ],
    [{ ...person, visits: 1, tipsGrosze: 7 }],
  );
  expect(result).toEqual({
    rows: [{ ...person, percent: null, commission: 46, tips: 7 }],
    total: 46,
    payout: 53,
  });
  expect(percentText(result.rows[0]!.percent, 'pl')).toBe('—');
});

it('rounds once after adding the brackets, including half a grosz', () => {
  const steps = [
    { fromGrosze: 0, percent: 20.1 },
    { fromGrosze: 1, percent: 29.9 },
    { fromGrosze: 2, percent: 75 },
  ];
  expect(stepExample({ steps, wholeMonth: false })).toEqual({ amount: 2, pay: 1 });
  expect(stepExample({ steps, wholeMonth: true })).toEqual({ amount: 2, pay: 2 });
});

it('omits the example without thresholds', () => {
  expect(stepExample({ steps: [], wholeMonth: true })).toBeUndefined();
});

const salon = { orgId: 'o', locationId: 'l', role: 'owner' };
const staff = {
  staffId: 'a',
  active: true,
  displayName: 'Anna',
  commissionPercent: 40,
  productCommissionPercent: 0,
};
const first = { fromGrosze: 0, percent: 40 };
const plan = { wholeMonth: true, steps: [first, { fromGrosze: 100, percent: 45.5 }] };
function apiReturning(ratePlan: unknown) {
  return {
    authed: vi.fn().mockResolvedValue({ staff: [{ ...staff, ratePlan }] }),
  } as unknown as BusinessApi;
}

it.each([{ steps: [] }, { steps: [first] }, { steps: undefined }, { steps: [first, null] }])(
  'rejects incomplete plans on read ($steps)',
  ({ steps }) => {
    return expect(readRates(apiReturning({ ...plan, steps }), salon)).rejects.toMatchObject({
      status: 502,
    });
  },
);

it('rejects empty returned plans after individual and shared changes', async () => {
  const api = apiReturning({ ...plan, steps: [] });
  await expect(saveRates(api, salon, 'a', { ratePlan: plan }, true)).rejects.toMatchObject({
    status: 502,
  });
  await expect(
    shareRate(api, salon, { ratePlan: plan }, [
      { staffId: 'a', before: { commissionPercent: 40 } },
    ]),
  ).rejects.toMatchObject({ status: 502 });
});

it('keeps valid fractional steps intact', async () => {
  expect(await readRates(apiReturning(plan), salon)).toEqual({
    staff: [{ ...staff, ratePlan: plan }],
  });
});
