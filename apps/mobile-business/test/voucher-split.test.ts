import { describe, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi } from '../src/api';
import { splitMoney, splitVoucher } from '../src/checkout';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { settlementFailure } from '../src/settlement';
import { typedVoucher, voucherProblem, voucherRefusal } from '../src/vouchers';

describe('a visit paid with a voucher and the rest in another way', () => {
  it.each([
    // balance, due, total with the tip → voucher, rest
    [30_000, 10_000, 10_000, 10_000, 0],
    [12_000, 12_000, 12_000, 12_000, 0],
    [8_000, 12_000, 12_000, 8_000, 4_000],
    [8_000, 12_000, 13_000, 8_000, 5_000],
    [13_000, 12_000, 13_000, 13_000, 0],
    // Short only of the tip: the tip is not split.
    [12_500, 12_000, 13_000, 12_000, 1_000],
    [0, 12_000, 12_000, 0, 12_000],
    [1, 12_000, 12_000, 1, 11_999],
  ])('%i on the voucher, %i due, %i in all', (balance, due, total, voucher, rest) => {
    expect(splitVoucher(balance, due, total)).toEqual({ voucher, rest });
  });

  it('shows both parts in one amount', () => {
    expect(splitMoney(8_000, 4_000, 'PLN', 'ru')).toBe('80 + 40\u00a0zł');
    expect(splitMoney(8_050, 4_000, 'PLN', 'pl')).toBe('80,50 + 40\u00a0zł');
  });

  it('asks only about a whole code, however it is typed', () => {
    for (const text of ['ABCD2345', ' abcd-2345 ', 'abcd 2345'])
      expect(typedVoucher(text)).toBe('ABCD2345');
    for (const text of ['', '   ', 'ABCD234', 'ABCD-234']) expect(typedVoucher(text)).toBe('');
    for (const text of ['ABCD23456', 'ABCD234Ż']) expect(typedVoucher(text)).toBeNull();
  });

  it('names each reason in every language', () => {
    for (const locale of LOCALES) {
      const t = DICTIONARIES[locale];
      const reasons = [
        voucherProblem('used', t),
        voucherProblem('expired', t),
        voucherProblem('cancelled', t),
        t.vouchers.notFound,
        voucherRefusal(new ApiError(409, '', 'VOUCHER_BALANCE_CHANGED'), t),
      ];
      expect(new Set(reasons.filter(Boolean)).size).toBe(5);
      expect(voucherProblem('active', t)).toBe('');
      expect(voucherRefusal(new ApiError(409, '', 'VERSION_CONFLICT'), t)).toBe('');
    }
  });

  it('keeps the visit open for another try only when nothing was paid', () => {
    expect(settlementFailure(new ApiError(409, '', 'VOUCHER_BALANCE_CHANGED'), false)).toBe(
      'voucher',
    );
    expect(settlementFailure(new ApiError(422, '', 'IDEMPOTENCY_KEY_REUSED'), false)).toBe(
      'refresh',
    );
  });

  it('sends the same key for the same visit and version', async () => {
    const send = vi.fn(async (url: string, _init: RequestInit) =>
      Response.json(url.includes('/auth/') ? { accessToken: 'a', refreshToken: 'r' } : {}),
    );
    const store = { get: async () => 'r', set: async () => {} };
    const api = new BusinessApi('', store, send as never);
    const checkout = { method: 'cash', tipGrosze: 0, totalGrosze: 1 } as const;
    for (const version of [3, 3, 4]) await api.checkout('o', 'l', 'visit', version, checkout);
    expect(
      send.mock.calls
        .filter(([url]) => url.endsWith('/payment'))
        .map(([, init]) => new Headers(init.headers).get('idempotency-key')),
    ).toEqual(['checkout-visit-3', 'checkout-visit-3', 'checkout-visit-4']);
  });
});
