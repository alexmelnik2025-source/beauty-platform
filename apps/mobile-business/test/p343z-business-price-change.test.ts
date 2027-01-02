import { expect, it } from 'vitest';
import { BusinessApi } from '../src/api';
import { visitDue } from '../src/checkout';
import { commissionSummary } from '../src/commissions';
import { overview } from '../src/dayOverview';
import { reportAmounts } from '../src/reports';

const past = '2026-12-29';
const next = '2026-12-30';
const staff = { id: 'anna', displayName: 'Anna' };
const service = { id: 'cut', name: 'Cut' };

function completed(date: string, priceGrosze: number, discountGrosze: number) {
  return {
    id: 'visit-' + date,
    date,
    staff,
    service,
    status: 'completed',
    paidAt: date + 'T12:00:00Z',
    priceGrosze,
    discountGrosze,
  };
}

function report(revenueGrosze: number, commissionPercent: number | null, commissionGrosze: number) {
  return {
    scope: 'location',
    totals: { revenueGrosze },
    products: { totalGrosze: 0 },
    staff: [{ ...staff, revenueGrosze, commissionPercent, commissionGrosze }],
    tips: { staff: [] },
    payouts: [{ ...staff, payoutGrosze: commissionGrosze }],
    amounts: {
      turnoverGrosze: revenueGrosze,
      commissionsGrosze: commissionGrosze,
      tipsDueGrosze: 0,
      payoutGrosze: commissionGrosze,
    },
    ownerEarningsGrosze: revenueGrosze - commissionGrosze,
  };
}

it('keeps the paid visit and past report intact across a price and rate change', async () => {
  const oldVisit = completed(past, 10_500, 500);
  const oldReport = report(10_000, 30, 3_000);
  let price = oldVisit.priceGrosze;
  let rate = 30;
  const base = '/v1/organizations/org/locations/salon';
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    async (url, init) => {
      if (url === '/v1/auth/refresh')
        return Response.json({ accessToken: 'access', refreshToken: 'refresh' });
      const path = url.slice(base.length);
      switch (`${init?.method} ${path}`) {
        case 'PATCH /services/cut':
          price = JSON.parse(String(init?.body)).priceGrosze;
          return Response.json({ ...service, version: 2, priceGrosze: price });
        case 'PUT /reports/commissions/anna':
          rate = JSON.parse(String(init?.body)).commissionPercent;
          return Response.json({ staff: [{ staffId: staff.id, commissionPercent: rate }] });
        case `GET /appointments/${oldVisit.id}`:
          return Response.json(oldVisit);
        case `GET /calendar?from=${past}&to=${next}`:
          return Response.json({ appointments: [oldVisit, completed(next, price, 0)] });
        case `GET /reports?from=${past}&to=${past}`:
          return Response.json(oldReport);
        case `GET /reports?from=${past}&to=${next}`:
          // The server adds the two payouts at their respective rates (30% and 50%).
          return Response.json(
            report(oldReport.totals.revenueGrosze + price, null, 3_000 + (price * rate) / 100),
          );
        default:
          throw new Error(`Unexpected request: ${init?.method} ${url}`);
      }
    },
  );

  async function history() {
    const visit = await api.appointment('org', 'salon', oldVisit.id);
    const day = await api.report('org', 'salon', past, past);
    return {
      price: visit.priceGrosze,
      net: visitDue(visit),
      amounts: reportAmounts(day),
      commissions: commissionSummary(day.staff, day.tips.staff),
    };
  }

  const before = await history();
  expect(before).toMatchObject({
    price: 10_500,
    net: 10_000,
    amounts: { turnover: 10_000, owner: 7_000, payout: 3_000 },
    commissions: { rows: [{ id: staff.id, percent: 30, commission: 3_000 }], payout: 3_000 },
  });

  await api.updateService('org', 'salon', service.id, { version: 1, priceGrosze: 15_000 });
  await expect(history()).resolves.toEqual(before);
  await api.setCommission('org', 'salon', staff.id, 50);

  const calendar = await api.calendarRange('org', 'salon', past, next);
  expect(overview(calendar.appointments, past, true, staff.id)).toMatchObject({
    expected: 10_500,
    earned: 10_000,
  });
  expect(overview(calendar.appointments, next, true, staff.id)).toMatchObject({
    expected: 15_000,
    earned: 15_000,
  });

  const period = await api.report('org', 'salon', past, next);
  expect(reportAmounts(period)).toEqual({ turnover: 25_000, owner: 14_500, payout: 10_500 });
  expect(commissionSummary(period.staff, period.tips.staff)).toMatchObject({
    rows: [{ id: staff.id, percent: null, commission: 10_500 }],
    payout: 10_500,
  });
  await expect(history()).resolves.toEqual(before);
});
