import { describe, expect, it } from 'vitest';
import type { SalonReport } from '../src/api';
import { commissionSummary } from '../src/commissions';
import { dayBars, reportMoney } from '../src/reports';

describe('report amounts in whole grosze', () => {
  it.each([
    [0, '0,00'],
    [1, '0,01'],
    [-1, '-0,01'],
    [2_147_483_647, '21474836,47'],
    [9_007_199_254_740_981, '90071992547409,81'],
    [-9_007_199_254_740_981, '-90071992547409,81'],
  ] as const)('shows %s grosze in PLN', (amount, decimal) => {
    expect(reportMoney('PLN', 'pl')(amount).replace(/\s/gu, '')).toBe(decimal + 'zł');
  });

  it('keeps a refund-only day visible and never paints a negative-width bar', () => {
    const refund = { date: '2026-11-02', completed: 0, revenueGrosze: -1 };
    const sale = { date: '2026-11-03', completed: 1, revenueGrosze: 1 };
    expect(dayBars([refund])).toEqual([{ ...refund, share: 0, best: false }]);
    expect(dayBars([refund, sale])).toEqual([
      { ...refund, share: 0, best: false },
      { ...sale, share: 1, best: true },
    ]);
  });

  it('adds server-rounded commissions and tips by staff ID, including refunds', () => {
    function person(
      id: string,
      commissionPercent: number | null,
      commissionGrosze: number | null,
    ): SalonReport['staff'][number] {
      return {
        id,
        displayName: id,
        commissionPercent,
        commissionGrosze,
        paid: 1,
        revenueGrosze: 101,
        completed: 1,
        noShow: 0,
        cancelledByClient: 0,
        cancelledBySalon: 0,
      };
    }
    const tips = (id: string, tipsGrosze: number) => ({
      id,
      displayName: id,
      visits: 1,
      tipsGrosze,
    });
    const result = commissionSummary(
      [
        person('owner', 50, 2_147_483_647),
        person('refund', 50, -51),
        person('zero', 0, 0),
        person('unset', null, null),
      ],
      [tips('unset', 100), tips('zero', -1), tips('owner', 1)],
    );
    expect(result.rows.map((row) => [row.id, row.commission, row.tips])).toEqual([
      ['owner', 2_147_483_647, 1],
      ['refund', -51, 0],
      ['zero', 0, -1],
    ]);
    expect(result.total).toBe(2_147_483_596);
    expect(result.payout).toBe(2_147_483_596);
    expect(commissionSummary([], [])).toEqual({ rows: [], total: 0, payout: 0 });
  });
});
