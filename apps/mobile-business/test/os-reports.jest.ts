import { describe, expect, it } from '@jest/globals';
import { reportAmounts, reportDays, reportGranularity, reportRange } from '../src/reports';

describe('owner report periods', () => {
  it('uses salon dates and always groups a year by month', () => {
    expect(reportRange('today', '2028-02-29')).toEqual({ from: '2028-02-29', to: '2028-02-29' });
    expect(reportRange('year', '2028-02-29')).toEqual({ from: '2028-01-01', to: '2028-02-29' });
    expect(reportGranularity('year', '2028-01-01', '2028-01-01')).toBe('month');
    expect(reportGranularity('custom', '2028-01-01', '2028-03-02')).toBe('day');
    expect(reportGranularity('custom', '2028-01-01', '2028-03-03')).toBe('month');
    expect(reportDays('2028-01-01', '2028-12-31')).toBe(366);
  });
  it('adds product sales and actual payouts, and hides owner earnings for own scope', () => {
    const input = {
      totals: { revenueGrosze: 20000 },
      products: { totalGrosze: 5000 },
      payouts: [{ payoutGrosze: 6100 }, { payoutGrosze: 1500 }],
      ownerEarningsGrosze: 18000,
    };
    expect(reportAmounts({ ...input, scope: 'location' })).toEqual({
      turnover: 25000,
      payout: 7600,
      owner: 18000,
    });
    expect(reportAmounts({ ...input, scope: 'own', payouts: [input.payouts[0]!] })).toEqual({
      turnover: 25000,
      payout: 6100,
      owner: null,
    });
  });
});
