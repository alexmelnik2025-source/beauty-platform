import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addDays, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * J074: a whole month with awkward grosze, a clock change, a VAT change in the middle and visits
 * at both midnights. The days and two parts of the month must add up to the month.
 */

const TZ = 'Europe/Warsaw';
const FROM = '2026-10-01';
const TO = '2026-10-31';
const DAYS = Array.from({ length: 31 }, (_, i) => addDays(FROM, i));

let ctx: TestContext;
let owner: SignedInUser;
let base: string;
let locationId: string;
let serviceId: string;
let kasia: string;
let olek: string;

type Row = Record<string, number>;
type Report = {
  totals: Row;
  days: (Row & { date: string })[];
  payments: { method: string; revenueGrosze: number }[];
  payouts: (Row & { staffId: string })[];
  ownerEarningsGrosze: number;
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Studio');
  locationId = org.locationId;
  base = `/v1/organizations/${org.orgId}/locations/${locationId}/reports`;
  serviceId = (
    await ctx.prisma.service.create({
      data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 9999 },
    })
  ).id;
  const person = async (displayName: string, commissionPermille: number) =>
    (await ctx.prisma.staffMember.create({ data: { locationId, displayName, commissionPermille } }))
      .id;
  kasia = await person('Kasia', 455);
  olek = await person('Olek', 333);
  // From the 16th the percent is counted without VAT; the rate changes with it.
  await ctx.prisma.vatSetting.createMany({
    data: [
      {
        locationId,
        fromDate: new Date('1970-01-01'),
        vatPayer: true,
        serviceVatPermille: 80,
        productVatPermille: 230,
      },
      {
        locationId,
        fromDate: new Date('2026-10-16'),
        vatPayer: true,
        serviceVatPermille: 230,
        productVatPermille: 230,
        serviceCommissionNet: true,
      },
    ],
  });
});

/** Olek is paid 33.3% up to 500 zł of the month and 47.7% above. */
async function steps(wholeMonth: boolean) {
  await ctx.prisma.$executeRaw`
    INSERT INTO payroll.staff_rate_step (staff_id, from_month, from_grosze, permille, whole_month)
    VALUES (${olek}::uuid, '2026-10', 0, 333, ${wholeMonth}),
           (${olek}::uuid, '2026-10', 50000, 477, ${wholeMonth})`;
}

async function visit(staffId: string, date: string, minute: number, n: number) {
  const startAt = new Date(zonedToInstant(date, minute, TZ));
  const endAt = new Date(startAt.getTime() + 15 * 60_000);
  const priceGrosze = 3333 + ((n * 7919) % 9001);
  const discountGrosze = n % 4 === 0 ? 777 : 0;
  await ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      status: 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      durationMinutes: 15,
      bufferMinutes: 0,
      priceGrosze,
      discountGrosze,
      paidAt: endAt,
      paymentMethod: (['card', 'cash', 'blik', 'transfer'] as const)[n % 4]!,
      splitCashGrosze: n % 4 === 0 ? 1001 : 0,
      tipGrosze: n % 3 === 0 ? 501 : 0,
      tipMethod: n % 3 === 0 ? 'card' : null,
    },
  });
  return priceGrosze - discountGrosze;
}

const get = async (path: string, query: object) => {
  const res = await ctx.http().get(`${base}${path}`).query(query).set(owner.auth).expect(200);
  return res.body;
};
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const byMethod = (rows: { method: string; amount: number }[]) => {
  const all: Record<string, number> = {};
  for (const { method, amount } of rows) all[method] = (all[method] ?? 0) + amount;
  return all;
};

it.each([false, true])(
  'adds up every day and both parts of a month to the grosz (rate for the whole month: %s)',
  async (wholeMonth) => {
    await steps(wholeMonth);
    let expected = 0;
    let n = 0;
    for (const day of DAYS) {
      expected += await visit(kasia, day, 0, n++);
      expected += await visit(olek, day, 23 * 60 + 45, n++);
    }
    // The last evening before and the first minutes after belong to other months.
    await visit(olek, '2026-09-30', 23 * 60 + 45, 1);
    await visit(kasia, '2026-11-01', 0, 1);

    const month = (await get('', { from: FROM, to: TO })) as Report;
    expect(month.totals).toMatchObject({ completed: 62, paid: 62, revenueGrosze: expected });

    const days = [];
    for (const date of DAYS) days.push(await get('/day-summary', { date, withSteps: 1 }));
    for (const [i, day] of days.entries()) {
      expect(day.staff.map((s: Row) => s.services!)).toMatchObject([
        [{ quantity: 1 }],
        [{ quantity: 1 }],
      ]);
      expect(month.days[i]).toMatchObject({
        date: DAYS[i],
        completed: 2,
        revenueGrosze: day.totalGrosze,
      });
    }
    expect(byMethod(month.payments.map((p) => ({ ...p, amount: p.revenueGrosze })))).toEqual(
      byMethod(
        days.flatMap((d) =>
          d.payments.map((p: { method: string; amountGrosze: number }) => ({
            method: p.method,
            amount: p.amountGrosze,
          })),
        ),
      ),
    );

    const parts = [
      (await get('', { from: FROM, to: '2026-10-17' })) as Report,
      (await get('', { from: '2026-10-18', to: TO })) as Report,
    ];
    for (const id of [kasia, olek]) {
      const paid = month.payouts.find((p) => p.staffId === id)!;
      for (const field of ['commissionGrosze', 'tipsGrosze', 'payoutGrosze', 'revenueGrosze']) {
        expect(sum(parts.map((p) => p.payouts.find((r) => r.staffId === id)![field]!))).toBe(
          paid[field],
        );
      }
      for (const field of ['commissionGrosze', 'payoutGrosze']) {
        expect(sum(days.map((d) => d.staff.find((s: { id: string }) => s.id === id)[field]))).toBe(
          paid[field],
        );
      }
    }
    expect(sum(days.map((d) => d.ownerShareGrosze))).toBe(month.ownerEarningsGrosze);
    expect(sum(parts.map((p) => p.ownerEarningsGrosze))).toBe(month.ownerEarningsGrosze);

    // Taxes and what is left: the same whether read by the day or from its lines.
    for (const date of ['2026-10-15', '2026-10-16', '2026-10-25']) {
      const net = await get('/day-net', { date });
      const summary = days[DAYS.indexOf(date)];
      expect(net.netGrosze).toBe(summary.ownerShareGrosze - net.vatGrosze);
      expect(net.commissionGrosze + net.monthTopUpGrosze).toBe(
        sum(summary.staff.map((s: Row) => s.commissionGrosze!)),
      );
    }
  },
);
