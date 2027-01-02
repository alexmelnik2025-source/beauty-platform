import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { readRates, saveRates, shareRate } from '../src/rateStepsApi';

const salon = { orgId: 'org', locationId: 'loc', role: 'owner' };
const first = { fromGrosze: 0, percent: 0 };
const last = { fromGrosze: 2_147_483_647, percent: 100 };
const ratePlan = { wholeMonth: false, steps: [first, last] };
const person = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 0,
  productCommissionPercent: 0,
  ratePlan,
};

function setup() {
  const authed = vi.fn();
  const commissions = vi.fn();
  const api = { authed, commissions } as unknown as BusinessApi;
  return { api, authed, commissions };
}

it.each([
  { commissionPercent: null },
  { commissionPercent: 0.1 },
  { commissionPercent: Number.MAX_VALUE },
  { productCommissionPercent: Number.MAX_VALUE },
  { ratePlan: { steps: [first, last] } },
  { ratePlan: { ...ratePlan, steps: [first, { ...last, percent: Number.MAX_VALUE }] } },
  { ratePlan: { ...ratePlan, steps: [first, { ...last, fromGrosze: last.fromGrosze + 1 }] } },
])('rejects the entire team when the second rate is invalid: %j', async (invalid) => {
  const { api, authed, commissions } = setup();
  authed.mockResolvedValueOnce({ staff: [person, { ...person, staffId: 'b', ...invalid }] });
  await expect(readRates(api, salon)).rejects.toMatchObject({ status: 502 });
  expect(commissions).not.toHaveBeenCalled();
});

it('retries the stepped read only on request and keeps zero and the maximum threshold', async () => {
  const { api, authed, commissions } = setup();
  const offline = new TypeError('Network request failed');
  const data = { staff: [person] };
  authed.mockRejectedValueOnce(offline).mockResolvedValueOnce(data);

  await expect(readRates(api, salon)).rejects.toBe(offline);
  expect(authed).toHaveBeenCalledTimes(1);
  await expect(readRates(api, salon)).resolves.toStrictEqual(data);
  expect(authed).toHaveBeenCalledTimes(2);
  expect(authed).toHaveBeenLastCalledWith(
    'GET',
    '/v1/organizations/org/locations/loc/reports/rate-steps',
  );
  expect(commissions).not.toHaveBeenCalled();
});

it('rejects a saved plan whose base rate disagrees with its zero first step', async () => {
  const { api, authed } = setup();
  authed.mockResolvedValueOnce({ staff: [{ ...person, commissionPercent: 40 }] });
  await expect(saveRates(api, salon, 'a', { ratePlan }, true)).rejects.toMatchObject({
    status: 502,
  });
});

it('retries a shared change with the same prior rates and rejects a duplicate acknowledgement', async () => {
  const { api, authed } = setup();
  const staff = [
    { staffId: 'a', before: { commissionPercent: null } },
    { staffId: 'b', before: { commissionPercent: 0 } },
  ];
  const offline = new TypeError('Network request failed');
  const data = { staff: [{ ...person, staffId: 'b' }, person] };
  authed
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce({ staff: [...data.staff, person] })
    .mockResolvedValueOnce(data);
  const save = () => shareRate(api, salon, { ratePlan }, staff);

  await expect(save()).rejects.toBe(offline);
  expect(authed).toHaveBeenCalledTimes(1);
  await expect(save()).rejects.toMatchObject({ status: 502 });
  await expect(save()).resolves.toStrictEqual(data);
  expect(authed.mock.calls).toEqual(
    Array(3).fill([
      'PATCH',
      '/v1/organizations/org/locations/loc/reports/commissions',
      { rule: { ratePlan }, staff },
    ]),
  );
});
