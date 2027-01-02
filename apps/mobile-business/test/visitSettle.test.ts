import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentDetail } from '../src/api';
import {
  settleVisit,
  VisitAmountChanged,
  visitDue,
  visitMoney,
  type Settlement,
} from '../src/checkout';
import { displayPhone } from '../src/phone';

const visit = {
  id: 'v',
  version: 1,
  status: 'confirmed',
  priceGrosze: 20000,
  discountGrosze: 4000,
  tipGrosze: 0,
} as AppointmentDetail;
const came = { ...visit, status: 'completed', version: 2 } as AppointmentDetail;
const card: Settlement = {
  dueGrosze: 16000,
  checkout: { method: 'card', tipGrosze: 0, totalGrosze: 16000 },
};
const api = {
  appointment: vi.fn(),
  setStatus: vi.fn(),
  setTip: vi.fn(),
  setPaid: vi.fn(),
  checkout: vi.fn(),
};
const steps: AppointmentDetail[] = [];
const settle = (from: AppointmentDetail, settlement: Settlement) =>
  settleVisit(api, 'o', 'l', from, settlement, (saved) => steps.push(saved));

beforeEach(() => {
  steps.length = 0;
  for (const mock of Object.values(api)) mock.mockReset();
});

describe('settleVisit', () => {
  it('marks a visit in progress as "came" and pays it with the new version', async () => {
    const paid = { ...came, version: 3, paidAt: 'now' };
    api.setStatus.mockResolvedValue(came);
    api.checkout.mockResolvedValue(paid);
    expect(await settle(visit, card)).toBe(paid);
    expect(api.setStatus.mock.calls).toEqual([['o', 'l', 'v', 1, 'completed']]);
    expect(api.checkout.mock.calls).toEqual([
      ['o', 'l', 'v', 2, (card as { checkout: object }).checkout],
    ]);
    expect(steps).toEqual([came]);
  });

  it('takes no money when the sum became different after "came"', async () => {
    // Bonuses the client set aside are known only now.
    api.setStatus.mockResolvedValue({ ...came, paidBonusGrosze: 2000 });
    await expect(settle(visit, card)).rejects.toBeInstanceOf(VisitAmountChanged);
    expect(api.checkout).not.toHaveBeenCalled();
    expect(steps).toHaveLength(1);
  });

  it('keeps "came" when the payment fails, so a retry only pays', async () => {
    api.setStatus.mockResolvedValue(came);
    api.checkout.mockRejectedValueOnce(new Error('voucher'));
    await expect(settle(visit, card)).rejects.toThrow('voucher');
    api.checkout.mockResolvedValue({ ...came, version: 3 });
    await settle(steps[0]!, card);
    expect(api.setStatus).toHaveBeenCalledTimes(1);
    expect(api.checkout).toHaveBeenCalledTimes(2);
  });

  it('does not mark "came" twice or pay when marking fails', async () => {
    api.setStatus.mockRejectedValue(new Error('offline'));
    await expect(settle(visit, card)).rejects.toThrow('offline');
    expect(api.checkout).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
  });

  it('saves the tip before a transfer and never twice', async () => {
    const transfer: Settlement = { dueGrosze: 16000, method: 'transfer', tipGrosze: 1600 };
    const tipped = { ...came, version: 3, tipGrosze: 1600 };
    api.appointment.mockResolvedValue(came);
    api.setTip.mockResolvedValue(tipped);
    api.setPaid.mockRejectedValueOnce(new Error('offline'));
    await expect(settle(came, transfer)).rejects.toThrow('offline');
    api.setPaid.mockResolvedValue({ ...tipped, version: 4 });
    await settle(steps[0]!, transfer);
    expect(api.setTip.mock.calls).toEqual([['o', 'l', 'v', 2, 1600]]);
    expect(api.setPaid.mock.calls.at(-1)).toEqual(['o', 'l', 'v', 3, true, 'transfer', undefined]);
  });

  it('sends exactly the shown bonuses and the version that was on the screen', async () => {
    // Someone else has changed the visit: the old version lets the server refuse.
    api.appointment.mockResolvedValue({ ...came, version: 9 });
    api.setPaid.mockResolvedValue(came);
    await settle(came, { dueGrosze: 16000, method: null, tipGrosze: 0, bonusGrosze: 16000 });
    expect(api.setPaid.mock.calls).toEqual([['o', 'l', 'v', 2, true, undefined, 16000]]);
  });

  it('does not mark a transfer as paid when a product was added on another phone', async () => {
    const fresh = { ...came, productsGrosze: 3995 };
    api.appointment.mockResolvedValue(fresh);
    await expect(
      settle(came, { dueGrosze: 16000, method: 'transfer', tipGrosze: 0 }),
    ).rejects.toBeInstanceOf(VisitAmountChanged);
    expect(api.setPaid).not.toHaveBeenCalled();
    expect(steps).toEqual([fresh]);
  });
});

it('counts what is due from every sum of the server', () => {
  expect(
    visitDue({ ...came, paidBonusGrosze: 1001, voucherGrosze: 500, productsGrosze: 3995 }),
  ).toBe(18494);
  expect(visitDue({ ...came, priceGrosze: null, discountGrosze: null })).toBe(0);
});

it('writes money without losing a grosz', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ');
  expect(plain(visitMoney(16000, 'PLN', 'ru'))).toBe('160,00 zł');
  expect(plain(visitMoney(16000, 'PLN', 'ru', true))).toBe('160 zł');
  expect(plain(visitMoney(3995, 'PLN', 'ru', true))).toBe('39,95 zł');
  expect(plain(visitMoney(1050, 'EUR', 'en', true))).toBe('10.50 EUR');
});

it('groups a Polish number and leaves the others as saved', () => {
  expect(displayPhone('+48600100200')).toBe('+48 600 100 200');
  expect(displayPhone('+380501234567')).toBe('+380501234567');
});

it('asks the server to refuse a plain payment of another sum with sales tax (USA)', async () => {
  const salesTax = {
    servicePercent: 10,
    productPercent: 0,
    serviceTaxGrosze: 1600,
    productTaxGrosze: 0,
  };
  const taxed = { ...came, salesTax } as AppointmentDetail;
  const transfer: Settlement = {
    dueGrosze: 17600,
    taxedDueGrosze: 17600,
    method: 'transfer',
    tipGrosze: 0,
  };
  api.appointment.mockResolvedValue(taxed);
  api.setPaid.mockResolvedValue(taxed);
  await settle(taxed, transfer);
  expect(api.setPaid.mock.calls[0]!.at(-1)).toBe(17600);
  // The owner changed the percent meanwhile.
  api.setPaid.mockClear();
  api.appointment.mockResolvedValue({ ...taxed, salesTax: { ...salesTax, servicePercent: 8 } });
  await expect(settle(taxed, transfer)).rejects.toBeInstanceOf(VisitAmountChanged);
  expect(api.setPaid).not.toHaveBeenCalled();
});
