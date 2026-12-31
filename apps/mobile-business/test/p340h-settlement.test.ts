import { expect, it, vi } from 'vitest';
import type { AppointmentDetail } from '../src/api';
import { settleVisit, VisitAmountChanged, checkoutAmounts, readVisitDue } from '../src/checkout';

const visit = {
  id: 'v',
  version: 1,
  status: 'completed',
  priceGrosze: 10000,
  tipGrosze: 0,
} as AppointmentDetail;
const transfer = { method: 'transfer', dueGrosze: 10000, tipGrosze: 0 } as const;
it.each([
  null,
  {},
  { ...visit, paidAt: 'now' },
  { ...visit, priceGrosze: '10000' },
  { ...visit, id: 'other' },
])('stops a transfer on an unsafe reread %o', async (response) => {
  const api = {
    appointment: vi.fn().mockResolvedValue(response),
    setStatus: vi.fn(),
    setPaid: vi.fn(),
    checkout: vi.fn(),
    setTip: vi.fn(),
  };
  await expect(settleVisit(api, 'o', 'l', visit, transfer, vi.fn())).rejects.toBeInstanceOf(
    VisitAmountChanged,
  );
  expect(api.setPaid).not.toHaveBeenCalled();
});
it('checks the amount again after saving the tip', async () => {
  const api = {
    appointment: vi.fn().mockResolvedValue(visit),
    setStatus: vi.fn(),
    setPaid: vi.fn(),
    checkout: vi.fn(),
    setTip: vi.fn().mockResolvedValue({ ...visit, version: 2, tipGrosze: 1, productsGrosze: 1 }),
  };
  await expect(
    settleVisit(api, 'o', 'l', visit, { ...transfer, tipGrosze: 1 }, vi.fn()),
  ).rejects.toBeInstanceOf(VisitAmountChanged);
  expect(api.setPaid).not.toHaveBeenCalled();
});
it('never concatenates product prices or accepts overflow', () => {
  expect(checkoutAmounts(100, '50' as unknown as number, '', 0, 0).validDiscount).toBe(false);
  expect(checkoutAmounts(Number.MAX_SAFE_INTEGER, 1, '', 0, 0).validDiscount).toBe(false);
});

it.each([null, { ...visit, paidAt: 'now' }, { ...visit, version: undefined }])(
  'does not charge after an unsafe arrival response %o',
  async (response) => {
    const api = {
      appointment: vi.fn(),
      setStatus: vi.fn().mockResolvedValue(response),
      setPaid: vi.fn(),
      checkout: vi.fn(),
      setTip: vi.fn(),
    };
    await expect(
      settleVisit(
        api,
        'o',
        'l',
        { ...visit, status: 'confirmed' },
        { dueGrosze: 10000, checkout: { method: 'cash', tipGrosze: 0, totalGrosze: 10000 } },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(VisitAmountChanged);
    expect(api.checkout).not.toHaveBeenCalled();
  },
);

it.each([{ version: undefined }, { paidAt: 'now' }, { productsGrosze: '123' }])(
  'checks the original visit before checkout %o',
  async (patch) => {
    const api = {
      appointment: vi.fn(),
      setStatus: vi.fn(),
      setPaid: vi.fn(),
      checkout: vi.fn(),
      setTip: vi.fn(),
    };
    await expect(
      settleVisit(
        api,
        'o',
        'l',
        { ...visit, ...patch } as AppointmentDetail,
        { dueGrosze: 10000, checkout: { method: 'cash', tipGrosze: 0, totalGrosze: 10000 } },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(VisitAmountChanged);
    expect(api.checkout).not.toHaveBeenCalled();
  },
);

it('has nothing left to pay when an old discount is larger than the price', () => {
  expect(readVisitDue({ priceGrosze: 3251, discountGrosze: 3252 })).toBe(0);
});
