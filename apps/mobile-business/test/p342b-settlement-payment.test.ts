import { describe, expect, it } from 'vitest';
import { ApiError, BusinessApi, type Checkout } from '../src/api';
import { splitVoucher } from '../src/checkout';
import { paymentBody, type PaymentMethod } from '../src/payment';
import { fiscalReport, settlementFailure } from '../src/settlement';

describe('settlement validation', () => {
  it.each([400, 422])('locates the nested voucher field on a rejected write (%i)', (status) => {
    const details = [
      { path: 'checkout.restMethod', message: 'Required' },
      { path: 'checkout.voucherCode', message: 'Too long' },
    ];
    const error = new ApiError(status, '', 'VALIDATION_ERROR', details);
    expect(settlementFailure(error, false)).toBe('voucher');
    expect(settlementFailure(error, true)).toBe('refresh');
    expect(
      settlementFailure(new ApiError(status, '', 'VALIDATION_ERROR', details.slice(0, 1)), false),
    ).toBe('input');
  });

  it('distinguishes a missing part from zero to the last grosz', () => {
    expect(fiscalReport('0,01', true, '0', '0.01')).toStrictEqual({
      totalGrosze: 1,
      servicesGrosze: 0,
      productsGrosze: 1,
    });
    expect(fiscalReport('0,01', true, '', '0.01')).toBeNull();
    expect(fiscalReport('0', true, '0', '0.01')).toBeNull();
  });
});

describe('plain payment edits', () => {
  it('omits a zero redemption while keeping the method and explicit note removal', () => {
    expect(paymentBody(2, true, 'card', 0, null)).toStrictEqual({
      version: 2,
      paid: true,
      method: 'card',
      paymentNote: null,
    });
    expect(paymentBody(2, true, 'card', 1)).toStrictEqual({
      version: 2,
      paid: true,
      method: 'card',
      bonusGrosze: 1,
    });
  });

  it.each(['mixed', 'voucher', undefined])(
    'does not clear or resend a checkout method (%s)',
    (method) => {
      expect(
        paymentBody(3, true, method as PaymentMethod | undefined, undefined, 'note'),
      ).toStrictEqual({
        version: 3,
        paid: true,
        paymentNote: 'note',
      });
    },
  );
});

describe('checkout with an interrupted response', () => {
  const split = splitVoucher(5001, 10002, 10002);
  const checkouts: Checkout[] = [
    { method: 'mixed', cashGrosze: 5001, totalGrosze: 10002, tipGrosze: 0 },
    {
      method: 'voucher',
      voucherCode: 'ABCD2345',
      voucherGrosze: split.voucher,
      restMethod: 'blik',
      totalGrosze: 10002,
      tipGrosze: 0,
    },
  ];

  it.each(checkouts)(
    'keeps both halves in one $method request and requires a refresh',
    async (checkout) => {
      const payments: unknown[] = [];
      const keys: (string | null)[] = [];
      const api = new BusinessApi(
        '',
        { get: async () => 'r', set: async () => {} },
        async (url, init) => {
          if (url.includes('/auth/')) return Response.json({ accessToken: 'a', refreshToken: 'r' });
          payments.push(JSON.parse(String(init?.body)));
          keys.push(new Headers(init?.headers).get('idempotency-key'));
          return new Response(payments.length === 1 ? '{"paid":tr' : '', { status: 200 });
        },
      );

      const result = api.checkout('org', 'location', 'visit', 4, checkout);
      await expect(result).rejects.toMatchObject({ status: 200 });
      await expect(result.catch((error: unknown) => settlementFailure(error, false))).resolves.toBe(
        'refresh',
      );
      expect(payments).toStrictEqual([{ version: 4, paid: true, checkout }]);
      // A manual retry for the same visit version must not create another charge.
      const retry = api.checkout('org', 'location', 'visit', 4, checkout);
      await expect(retry.catch((error: unknown) => settlementFailure(error, false))).resolves.toBe(
        'refresh',
      );
      expect(keys).toEqual(['checkout-visit-4', 'checkout-visit-4']);
      if (checkout.method === 'voucher') {
        expect(split).toStrictEqual({ voucher: 5001, rest: 5001 });
      }
    },
  );
});
