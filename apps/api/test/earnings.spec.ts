import { describe, expect, it } from 'vitest';
import { ownerEarnings, payouts, servicesRanking, timeSeries } from '../src/reports/earnings';

/** RP (08.12): owner earnings, payouts, the services ranking and the series by month. */

describe('payouts and owner earnings', () => {
  it('commission of the period rounded once to whole grosze, tips added to the payout', () => {
    const rows = payouts(
      [
        // 100,05 zł × 45,5% = 45,52275 zł → 45,52 zł
        {
          id: 'a',
          displayName: 'Kasia',
          completed: 3,
          revenueGrosze: 10005,
          commissionPermille: 455,
          productCommissionPermille: 0,
        },
        // 0,10 zł × 45% = 0,045 zł → 0,05 zł (half up)
        {
          id: 'b',
          displayName: 'Ola',
          completed: 1,
          revenueGrosze: 10,
          commissionPermille: 450,
          productCommissionPermille: 0,
        },
        // No commission set: everything stays with the owner, the tips are still hers.
        {
          id: 'c',
          displayName: 'Ewa',
          completed: 2,
          revenueGrosze: 9000,
          commissionPermille: null,
          productCommissionPermille: 0,
        },
        // 100% and 0%
        {
          id: 'd',
          displayName: 'Iga',
          completed: 1,
          revenueGrosze: 5000,
          commissionPermille: 1000,
          productCommissionPermille: 0,
        },
        {
          id: 'e',
          displayName: 'Zoe',
          completed: 1,
          revenueGrosze: 5000,
          commissionPermille: 0,
          productCommissionPermille: 0,
        },
      ],
      new Map([
        ['a', 1000],
        ['c', 250],
      ]),
    );
    expect(
      rows.map((r) => [r.commissionPercent, r.commissionGrosze, r.tipsGrosze, r.payoutGrosze]),
    ).toEqual([
      [45.5, 4552, 1000, 5552],
      [45, 5, 0, 5],
      [null, 0, 250, 250],
      [100, 5000, 0, 5000],
      [0, 0, 0, 0],
    ]);
    expect(rows[0]).toEqual({
      staffId: 'a',
      name: 'Kasia',
      servicesCount: 3,
      revenueGrosze: 10005,
      commissionPercent: 45.5,
      commissionGrosze: 4552,
      productsGrosze: 0,
      productCommissionPercent: 0,
      productCommissionGrosze: 0,
      tipsGrosze: 1000,
      payoutGrosze: 5552,
    });
    // Revenue 290,15 zł − commissions 95,57 zł + products 30 zł; tips (12,50 zł) not in it.
    expect(ownerEarnings(10005 + 10 + 9000 + 5000 + 5000, 3000, rows)).toBe(
      29015 - (4552 + 5 + 5000) + 3000,
    );
    expect(ownerEarnings(0, 0, [])).toBe(0);
  });

  it('owner 08.12.2026: a separate commission on the products sold at the specialist’s visits', () => {
    const rows = payouts(
      [
        // Services 100 zł × 40% = 40 zł; products 59,99 zł × 12,5% = 7,49875 zł → 7,50 zł.
        {
          id: 'a',
          displayName: 'Kasia',
          completed: 2,
          revenueGrosze: 10000,
          commissionPermille: 400,
          productCommissionPermille: 125,
        },
        // Product percent not set (0): her products stay with the owner.
        {
          id: 'b',
          displayName: 'Ola',
          completed: 1,
          revenueGrosze: 5000,
          commissionPermille: 500,
          productCommissionPermille: 0,
        },
        // Only a product commission, no service commission set.
        {
          id: 'c',
          displayName: 'Ewa',
          completed: 1,
          revenueGrosze: 3000,
          commissionPermille: null,
          productCommissionPermille: 100,
        },
      ],
      new Map([['a', 500]]),
      new Map([
        ['a', 5999],
        ['b', 4000],
        ['c', 1005],
      ]),
    );
    expect(
      rows.map((r) => [
        r.productsGrosze,
        r.productCommissionPercent,
        r.productCommissionGrosze,
        r.payoutGrosze,
      ]),
    ).toEqual([
      [5999, 12.5, 750, 4000 + 750 + 500],
      [4000, 0, 0, 2500],
      // 10,05 zł × 10% = 1,005 zł → 1,01 zł (half up)
      [1005, 10, 101, 101],
    ]);
    // Services 180 zł − service commissions 65 zł + products (with one sold without a visit,
    // 20 zł) 130,04 zł − product commissions 8,51 zł; tips not in it.
    expect(ownerEarnings(18000, 5999 + 4000 + 1005 + 2000, rows)).toBe(
      18000 - (4000 + 2500) + (5999 + 4000 + 1005 + 2000) - (750 + 101),
    );
  });
});

describe('services ranking', () => {
  const service = (id: string, completed: number, revenueGrosze: number) => ({
    id,
    name: id.toUpperCase(),
    completed,
    revenueGrosze,
  });

  it('best by visits then revenue, worst only sold ones and not repeated', () => {
    const list = [
      service('a', 10, 50000),
      service('b', 7, 70000),
      service('c', 7, 80000),
      service('d', 5, 10000),
      service('e', 4, 4000),
      service('f', 3, 9000),
      service('g', 1, 3000),
      service('h', 1, 2000),
      service('i', 2, 0),
      service('z', 0, 0),
    ];
    const { best, worst } = servicesRanking(list);
    expect(best.map((s) => s.id)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(worst.map((s) => s.id)).toEqual(['h', 'g', 'i', 'f']);
    expect(worst[0]).toEqual({ id: 'h', name: 'H', completed: 1, revenueGrosze: 2000 });
  });

  it('nothing sold: both empty', () => {
    expect(servicesRanking([service('z', 0, 0)])).toEqual({ best: [], worst: [] });
  });
});

describe('time series', () => {
  const days = [
    { date: '2026-01-30', completed: 1, revenueGrosze: 100 },
    { date: '2026-01-31', completed: 2, revenueGrosze: 200 },
    { date: '2026-02-01', completed: 3, revenueGrosze: 300 },
  ];

  it('by day keeps each day', () => {
    expect(timeSeries(days, 'day')).toEqual([
      { key: '2026-01-30', from: '2026-01-30', to: '2026-01-30', completed: 1, revenueGrosze: 100 },
      { key: '2026-01-31', from: '2026-01-31', to: '2026-01-31', completed: 2, revenueGrosze: 200 },
      { key: '2026-02-01', from: '2026-02-01', to: '2026-02-01', completed: 3, revenueGrosze: 300 },
    ]);
  });

  it('by month adds up the days of the period in each month', () => {
    expect(timeSeries(days, 'month')).toEqual([
      { key: '2026-01', from: '2026-01-30', to: '2026-01-31', completed: 3, revenueGrosze: 300 },
      { key: '2026-02', from: '2026-02-01', to: '2026-02-01', completed: 3, revenueGrosze: 300 },
    ]);
  });
});
