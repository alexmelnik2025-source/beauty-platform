import { expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { readDayReport } from '../src/dayReport';

const salon = { orgId: 'o', locationId: 'l', currency: 'PLN', role: 'manager' };
const date = '2027-01-01';
const summary = { scope: 'location', staff: [], payments: [], totalGrosze: 0, ownerShareGrosze: 0 };
const read = (authed: ReturnType<typeof vi.fn>, role = salon.role) =>
  readDayReport({ authed } as unknown as BusinessApi, { ...salon, role }, date);

it('rejects a previous day even when all legacy responses agree', async () => {
  const yesterday = '2026-12-31';
  const authed = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(404, 'missing'))
    .mockResolvedValueOnce({ ...summary, date: yesterday })
    .mockResolvedValueOnce({ date: yesterday, revenueGrosze: 0, payments: [], netGrosze: 0 });
  await expect(read(authed, 'owner')).rejects.toBeInstanceOf(ApiError);
});

it('keeps an undated legacy summary on the requested day', async () => {
  const authed = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(501, 'missing'))
    .mockResolvedValueOnce(summary);
  expect(await read(authed)).toMatchObject({ date, revenueGrosze: 0, services: 0, clients: null });
  expect(authed).toHaveBeenCalledTimes(2);
});
