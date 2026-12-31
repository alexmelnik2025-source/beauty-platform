import { expect, it, jest } from '@jest/globals';
import type { BusinessApi, Calendar, ServiceList } from '../src/api';
import { readDayNet } from '../src/dayNet';
import { dayWindows, overview } from '../src/dayOverview';
import { dayMoney } from '../src/daySummary';

type Visit = Calendar['appointments'][number];

function visit(date: string, start: string, end: string, id = 'v'): Visit {
  return {
    id,
    date,
    start,
    end,
    blockedUntil: end,
    status: 'completed',
    staff: { id: 'a' },
    customer: { id },
    priceGrosze: 2500,
    discountGrosze: 100,
  } as Visit;
}

function windows(date: string, appointments: Visit[], start: string, end: string) {
  const calendar = {
    location: { timezone: 'Europe/Warsaw' },
    appointments,
    staff: [{ id: 'a', displayName: 'Anna', days: [{ date, intervals: [{ start, end }] }] }],
  } as Calendar;
  const services = [{ active: true, durationMinutes: 30, staffIds: ['a'] }] as ServiceList;
  return dayWindows(calendar, services, date, 'a', new Date('2026-01-01T00:00:00Z')).map((gap) => [
    gap.start,
    gap.end,
  ]);
}

it('keeps the whole shift available and money private on empty and cancellation-only days', () => {
  const date = '2026-12-31';
  const cancelled: Visit = {
    ...visit(date, '2026-12-31T08:00:00Z', '2026-12-31T09:00:00Z'),
    status: 'cancelled',
    blockedUntil: '2026-12-31T09:15:00Z',
  };
  for (const visits of [[], [cancelled]]) {
    expect(windows(date, visits, '09:00', '11:00')).toEqual([[540, 660]]);
    expect(overview(visits, date, false)).toEqual({
      visits: 0,
      arrived: 0,
      clients: 0,
      expected: null,
      earned: null,
    });
  }
});

it('credits a visit once on its Warsaw start date but reserves cleanup on the next day', () => {
  const date = '2026-12-31';
  const next = '2027-01-01';
  // 23:30–00:15 local, with cleanup until 00:30. Both endpoints are on Dec 31 in UTC.
  const visits = [
    {
      ...visit(date, '2026-12-31T22:30:00Z', '2026-12-31T23:15:00Z'),
      blockedUntil: '2026-12-31T23:30:00Z',
    },
  ];
  expect(overview(visits, date, true)).toEqual({
    visits: 1,
    clients: 1,
    arrived: 1,
    expected: 2500,
    earned: 2400,
  });
  expect(overview(visits, next, true)).toEqual({
    visits: 0,
    clients: 0,
    arrived: 0,
    expected: 0,
    earned: 0,
  });
  expect(windows(date, visits, '23:00', '24:00')).toEqual([[1380, 1410]]);
  expect(windows(next, visits, '00:00', '01:00')).toEqual([[30, 60]]);
});

it('does not offer the missing Warsaw hour or join gaps across it in spring', () => {
  expect(windows('2026-03-29', [], '01:30', '03:30')).toEqual([
    [90, 120],
    [180, 210],
  ]);
});

it('counts both autumn visits at 02:00 but blocks their shared clock interval only once', () => {
  const date = '2026-10-25';
  const visits = [
    visit(date, '2026-10-25T00:00:00Z', '2026-10-25T00:30:00Z', 'first'),
    visit(date, '2026-10-25T01:00:00Z', '2026-10-25T01:30:00Z', 'second'),
  ];
  expect(overview(visits, date, true)).toEqual({
    visits: 2,
    clients: 2,
    arrived: 2,
    expected: 5000,
    earned: 4800,
  });
  expect(windows(date, visits, '02:00', '03:00')).toEqual([[150, 180]]);
});

it('subtracts a product refund and reverses the commission without creating tips', () => {
  const totals = dayMoney(
    [
      {
        id: 'a',
        name: 'Anna',
        services: [],
        productsQuantity: -1,
        productsGrosze: -2500,
        totalGrosze: -2500,
        tipsGrosze: 0,
        commissionPercent: 0,
        commissionGrosze: 0,
        productCommissionPercent: 10,
        productCommissionGrosze: -250,
        payoutGrosze: -250,
      },
    ],
    1000,
  );
  expect(totals).toMatchObject({
    visits: 0,
    quantity: -1,
    products: -1500,
    total: -1500,
    productPay: -250,
    payout: -250,
    dueTips: 0,
    paidTips: 0,
    share: -1250,
  });
});

it.each([0, -2500])(
  'preserves a day-net report with revenue of %i grosze',
  async (revenueGrosze) => {
    const date = '2026-03-29';
    const report = {
      date,
      revenueGrosze,
      netGrosze: revenueGrosze,
      payments: revenueGrosze ? [{ method: 'card', amountGrosze: revenueGrosze }] : [],
    };
    const authed = jest.fn(async () => report);
    const api = { authed } as unknown as BusinessApi;
    await expect(readDayNet(api, { orgId: 'o', locationId: 'a/b' }, date)).resolves.toEqual(report);
    expect(authed).toHaveBeenCalledWith(
      'GET',
      '/v1/organizations/o/locations/a%2Fb/reports/day-net?date=2026-03-29',
    );
  },
);
