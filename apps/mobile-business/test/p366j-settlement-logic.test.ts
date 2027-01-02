import { describe, expect, it } from 'vitest';
import { ApiError, BusinessApi } from '../src/api';
import { fiscalReport, settlementFailure } from '../src/settlement';

describe('fiscal report boundaries', () => {
  it('carries the last grosz into the maximum total', () => {
    expect(fiscalReport('1 000 000,00', true, '999 999.99', '0,01')).toStrictEqual({
      totalGrosze: 100_000_000,
      servicesGrosze: 99_999_999,
      productsGrosze: 1,
    });
    expect(fiscalReport('1 000 000,01', true, '1 000 000', '0,01')).toBeNull();
  });

  it('keeps an explicit zero product amount at the limit', () => {
    expect(fiscalReport('1000000', true, '1000000', '0.00')).toStrictEqual({
      totalGrosze: 100_000_000,
      servicesGrosze: 100_000_000,
      productsGrosze: 0,
    });
  });

  it.each([
    ['0', '0.004', '0'],
    ['0.01', '0', '0,005'],
    ['1.005', '1', '0.01'],
  ])('rejects fractional grosze instead of rounding %s = %s + %s', (total, services, products) => {
    expect(fiscalReport(total, true, services, products)).toBeNull();
  });

  it('rejects a refund offset even when the net total is zero', () => {
    expect(fiscalReport('0', true, '19,99', '-19,99')).toBeNull();
  });
});

describe('refund failures', () => {
  it('requires fresh totals when the refund response ends mid-value', async () => {
    const requests: unknown[] = [];
    const api = new BusinessApi(
      '',
      { get: async () => 'r', set: async () => {} },
      async (url, init) => {
        if (url.includes('/auth/')) return Response.json({ accessToken: 'a', refreshToken: 'r' });
        requests.push(JSON.parse(String(init?.body)));
        return new Response('{"paid":fal', { status: 200 });
      },
    );

    const refund = api.setPaid('org', 'location', 'visit', 7, false);
    await expect(refund).rejects.toMatchObject({ status: 200 });
    await expect(refund.catch((error: unknown) => settlementFailure(error, false))).resolves.toBe(
      'refresh',
    );
    expect(requests).toStrictEqual([{ version: 7, paid: false }]);
  });

  it('allows correction only when the refund write itself was rejected', () => {
    const incomplete = new ApiError(422, '');
    expect(settlementFailure(incomplete, false)).toBe('input');
    expect(settlementFailure(incomplete, true)).toBe('refresh');
  });
});
