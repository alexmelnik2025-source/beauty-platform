import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { registeredResponseSchema } from '../src/common/openapi';
import type { Prisma } from '../src/generated/prisma/client';
import { dayReport } from '../src/reports/day-report';
import type { DayLine } from '../src/reports/day-net';
import type { DayReport } from '../src/reports/reports.responses';
import { vatHistory } from '../src/reports/vat';
import { spreadParts } from '../src/reports/visit-tender';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';

let ctx: TestContext, owner: SignedInUser;
let orgId: string, locationId: string, base: string, serviceId: string;
const tz = 'Europe/Warsaw';
const today = localToday(Date.now(), tz);
const month = today.slice(0, 7);
// A day of a finished month: its earlier days exist whatever today is.
const date = addDays(month + '-01', -10);
const earlier = addDays(date, -1);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(base + '/services')
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10800 })
    .expect(201);
  serviceId = service.body.id;
});

const person = async (
  displayName: string,
  commissionPermille: number | null = 400,
  productCommissionPermille = 100,
) =>
  (
    await ctx.prisma.staffMember.create({
      data: { locationId, displayName, commissionPermille, productCommissionPermille },
    })
  ).id;
const client = async (name: string) =>
  (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name, phone: '+48' + crypto.randomUUID() },
    })
  ).id;

type Sale = {
  name?: string;
  price: number;
  cost?: number | null;
  quantity?: number;
  by?: string | null;
};
async function visit(
  staffId: string,
  index: number,
  data: Partial<Prisma.AppointmentUncheckedCreateInput> & { sales?: Sale[]; day?: string } = {},
) {
  const { sales = [], day = date, ...rest } = data;
  const startAt = new Date(zonedToInstant(day, 8 * 60 + index * 30, tz));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10800,
      paidAt: endAt,
      paymentMethod: 'card',
      productSales: {
        create: sales.map((sale) => ({
          locationId,
          name: sale.name ?? 'Glina',
          quantity: sale.quantity ?? 1,
          unitPriceGrosze: sale.price,
          unitCostGrosze: sale.cost ?? null,
          saleStaffId: sale.by ?? null,
          withoutStaff: sale.by === null,
        })),
      },
      ...rest,
    },
  });
}
async function order(day: string, minute: number, pickup: boolean, price: number, shipping = 0) {
  const at = new Date(zonedToInstant(day, minute, tz));
  await ctx.prisma.shopOrder.create({
    data: {
      locationId,
      tokenHash: crypto.randomUUID(),
      status: 'delivered',
      deliveredAt: at,
      pickupAt: pickup ? at : null,
      name: 'Anna',
      email: 'client@example.org',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: shipping,
      totalGrosze: price + shipping,
      items: { create: { name: 'Szampon', unitPriceGrosze: price, quantity: 1 } },
    },
  });
}
async function join(role: 'manager' | 'staff', permissions = {}) {
  const user = await signUp(ctx, `${role}-${crypto.randomUUID()}@example.com`);
  await ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      role,
      locations: { create: { locationId } },
      permissionOverrides: permissions,
    },
  });
  return user;
}

const get = async (path: string, auth = owner.auth, day = date) =>
  (await ctx.http().get(`${base}/reports/${path}`).query({ date: day }).set(auth).expect(200)).body;
async function reportOf(auth = owner.auth, day = date): Promise<DayReport> {
  const report = await get('day-report', auth, day);
  expect(registeredResponseSchema('DayReport').safeParse(report).error?.issues ?? []).toEqual([]);
  return report;
}
const vat = (more = {}) =>
  ctx
    .http()
    .put(`${base}/reports/vat-settings`)
    .set(owner.auth)
    .send({ vatPayer: true, serviceVatPercent: 8, productVatPercent: 23, ...more })
    .expect(200);

const sum = (values: (number | null)[]) => values.reduce<number>((a, b) => a + (b ?? 0), 0);
type Payments = DayReport['payments'];
const byMethod = (parts: { payments: Payments }[]) => {
  const all: Record<string, number> = {};
  for (const { method, amountGrosze } of parts.flatMap((part) => part.payments))
    all[method] = (all[method] ?? 0) + amountGrosze;
  return all;
};
/** Every zloty exactly once: the specialists + "Sprzedaż" = the salon = the net of the day. */
function expectWhole(report: DayReport) {
  const parts = [...report.staff, ...(report.sale ? [report.sale] : [])];
  expect(sum(parts.map((p) => p.revenueGrosze))).toBe(report.revenueGrosze);
  expect(byMethod(parts)).toEqual(byMethod([report]));
  for (const part of [...parts, report]) {
    expect(sum(part.payments.map((p) => p.amountGrosze))).toBe(part.revenueGrosze);
  }
  for (const part of parts)
    expect(sum(part.rows.filter((r) => r.paid).map((r) => r.amountGrosze))).toBe(
      part.revenueGrosze,
    );
  expect(sum(report.staff.map((p) => p.services))).toBe(report.services);
  expect(sum(report.staff.map((p) => p.commissionGrosze))).toBe(report.commissionGrosze);
  expect(report.servicesGrosze + report.productsGrosze).toBe(report.revenueGrosze);
  for (const p of report.staff)
    expect(p.serviceCommissionGrosze + p.productCommissionGrosze + p.monthTopUpGrosze).toBe(
      p.commissionGrosze,
    );
  if (!report.net) return;
  const { net } = report;
  expect(net.revenueGrosze).toBe(report.revenueGrosze);
  expect(net.payments).toEqual(report.payments);
  expect(net.commissionGrosze + net.monthTopUpGrosze).toBe(report.commissionGrosze);
  for (const field of [
    'vatGrosze',
    'purchaseCostGrosze',
    'productsWithoutCost',
    'netGrosze',
  ] as const)
    expect([field, sum(parts.map((p) => p[field]))]).toEqual([field, net[field] ?? 0]);
  for (const part of parts)
    expect(part.netGrosze).toBe(
      part.revenueGrosze -
        (part.vatGrosze ?? 0) -
        ('commissionGrosze' in part ? part.commissionGrosze : 0) -
        part.purchaseCostGrosze!,
    );
}

async function mixedDay() {
  const ilian = await person('Ilian', 333, 77);
  const nazar = await person('Nazar', null);
  const olga = await person('Olga');
  const zofia = await person('Zofia');
  await ctx
    .http()
    .patch(`${base}/reports/commissions/${olga}`)
    .set(owner.auth)
    .send({
      ratePlan: {
        wholeMonth: true,
        steps: [
          { fromGrosze: 0, percent: 40 },
          { fromGrosze: 20000, percent: 50 },
        ],
      },
    })
    .expect(200);
  // The plan was already there that month.
  await ctx.prisma.$executeRaw`
    UPDATE payroll.staff_rate_step SET from_month = ${date.slice(0, 7)}`;
  const [adam, ewa] = [await client('Adam'), await client('Ewa')];

  // Ilian: a discount with split cash, a sale credited to Nazar, bonuses, somebody without a card.
  await visit(ilian, 0, {
    customerId: adam,
    priceGrosze: 9999,
    discountGrosze: 1000,
    paymentNote: 'Reszta kartą',
    splitCashGrosze: 10000,
    sales: [
      { name: 'Olejek', price: 3333, cost: 1200, quantity: 2 },
      { name: 'Pasta', price: 4101, cost: 2000, by: nazar },
    ],
  });
  await visit(ilian, 1, { customerId: adam, priceGrosze: 5001, paymentMethod: 'blik' });
  await visit(ilian, 2, {
    bonusServiceGrosze: 555,
    bonusProductGrosze: 101,
    paymentMethod: 'cash',
    sales: [
      { name: 'Grzebień', price: 1999 },
      { name: 'Szczotka', price: 7001, cost: 1000, by: null },
    ],
  });
  // Nazar earns no commission. A voucher for a part, one for the whole bill, Adam again.
  const partly = await visit(nazar, 3, { customerId: ewa, tipGrosze: 700 });
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code: 'BBBBBBBB',
      amountGrosze: 20000,
      balanceGrosze: 16000,
      paymentMethod: 'cash',
      createdAt: new Date(zonedToInstant(date, 600, tz)),
      uses: { create: { appointmentId: partly.id, amountGrosze: 4000 } },
    },
  });
  await visit(nazar, 4, {
    customerId: adam,
    checkoutMethod: 'voucher',
    paymentMethod: null,
    sales: [{ price: 2500, cost: 900 }],
  });
  await visit(nazar, 5, { paymentMethod: null });
  // Olga passes the step of the month today, so she is also paid for yesterday.
  await visit(olga, 0, { day: earlier });
  await visit(olga, 6, { paymentMethod: 'transfer', sales: [{ price: 101 }] });
  // Paid and refunded, over and never paid, not over, cancelled.
  const refunded = await visit(olga, 7, { customerId: ewa });
  // The reversal in this fixture happened on the day of the visit, before month-end.
  vi.useFakeTimers({ toFake: ['Date'], now: refunded.endAt });
  try {
    await ctx
      .http()
      .post(`${base}/appointments/${refunded.id}/payment`)
      .set(owner.auth)
      .send({ paid: false, version: refunded.version })
      .expect(200);
  } finally {
    vi.useRealTimers();
  }
  await visit(ilian, 8, { paidAt: null, paymentMethod: null, sales: [{ price: 500 }] });
  await visit(ilian, 9, { paidAt: null, paymentMethod: null, status: 'confirmed' });
  await visit(ilian, 10, { paidAt: null, paymentMethod: null, status: 'cancelled' });
  // Zofia sold something at a visit of Ilian's and served nobody.
  await visit(ilian, 11, { discountGrosze: 10800, sales: [{ price: 8000, by: zofia }] });
  await order(date, 1020, true, 10000);
  await order(date, 1080, false, 5735, 1500);
  return { ilian, nazar, olga, zofia, adam };
}

describe('the day by specialist', () => {
  it('counts every zloty of a mixed day exactly once', async () => {
    await vat();
    const { ilian, nazar, olga, zofia } = await mixedDay();
    const report = await reportOf();
    expectWhole(report);
    expect(report.net).toEqual(await get('day-net'));
    const of = (id: string) => report.staff.find((p) => p.id === id)!;

    expect(report.staff.map((p) => p.name)).toEqual(['Ilian', 'Nazar', 'Olga', 'Zofia']);
    // Services: 5 of Ilian's (one unpaid), 3 of Nazar's, 2 of Olga's (one refunded).
    expect(report.staff.map((p) => p.services)).toEqual([5, 3, 2, 0]);
    // Adam came twice to Ilian and once to Nazar, Ewa to Nazar and Olga; six without a card.
    expect(report.staff.map((p) => p.clients)).toEqual([4, 3, 2, 0]);
    expect([report.clients, report.services]).toEqual([2 + 3 + 1 + 1, 10]);

    expect(of(ilian)).toMatchObject({
      revenueGrosze: 8999 + 6666 + 5001 + 10800 + 1999,
      servicePercent: 33.3,
      productPercent: 7.7,
    });
    // The product credited to Nazar is his, though it was sold at Ilian's visit.
    expect(of(nazar).revenueGrosze).toBe(4101 + 3 * 10800 + 2500);
    expect(of(nazar)).toMatchObject({ tipsGrosze: 700, serviceCommissionGrosze: 0 });
    expect(of(nazar).rows[0]).toMatchObject({
      customer: 'Adam',
      // The note belongs to the specialist of the visit.
      note: null,
      items: [{ name: 'Pasta', quantity: 1 }],
      amountGrosze: 4101,
      paid: true,
    });
    expect(byMethod([of(nazar)])).toMatchObject({ voucher: 4000 + 13300, unknown: 10800 });
    // Steps: no percent to show, and the difference for the earlier day is named.
    expect(of(olga)).toMatchObject({
      servicePercent: null,
      serviceCommissionGrosze: 5400,
      monthTopUpGrosze: 1080,
    });
    expect(of(zofia)).toMatchObject({ clients: 0, revenueGrosze: 8000 });

    // The rows: the first visit has its service and product, the unpaid ones say so.
    expect(of(ilian).rows.map((r) => [r.time, r.amountGrosze, r.paid])).toEqual([
      ['08:00', 8999 + 6666, true],
      ['08:30', 5001, true],
      ['09:00', 10800 + 1999, true],
      ['12:00', 11300, false],
      ['13:30', 0, true],
    ]);
    expect(of(ilian).rows[0]).toMatchObject({
      customer: 'Adam',
      source: 'visit',
      note: 'Reszta kartą',
      items: [
        { name: 'Strzyżenie', quantity: 1 },
        { name: 'Olejek', quantity: 2 },
      ],
      methods: ['cash', 'card'],
    });
    expect(of(olga).rows.map((r) => r.paid)).toEqual([true, false]);

    expect(report.sale).toMatchObject({
      quantity: 3,
      revenueGrosze: 7001 + 10000 + 5735,
      productsWithoutCost: 2,
      purchaseCostGrosze: 1000,
    });
    expect(report.sale!.rows.map((r) => [r.time, r.source, r.items[0]!.name, r.methods])).toEqual([
      ['09:00', 'visit', 'Szczotka', ['cash', 'bonus']],
      ['17:00', 'pickup', 'Szampon', ['other']],
      ['18:00', 'courier', 'Szampon', ['other']],
    ]);
  });

  it('takes the sales over the counter once: to their specialist or to "Sprzedaż", as the till', async () => {
    await vat();
    const { nazar } = await mixedDay();
    const user = await join('staff', { viewOwnEarnings: true });
    await ctx.prisma.staffMember.update({ where: { id: nazar }, data: { userId: user.userId } });
    const before = await reportOf();
    const sell = (
      minute: number,
      paymentMethod: 'cash' | 'card' | 'blik',
      by: string | null,
      items: Sale[],
      more: Partial<Prisma.CounterSaleUncheckedCreateInput> = {},
    ) => {
      const createdAt = new Date(zonedToInstant(date, minute, tz));
      return ctx.prisma.counterSale.create({
        data: {
          locationId,
          paymentMethod,
          createdByUserId: owner.userId,
          createdAt,
          lines: {
            create: items.map((item) => ({
              locationId,
              name: item.name!,
              quantity: item.quantity ?? 1,
              unitPriceGrosze: item.price,
              unitCostGrosze: item.cost ?? null,
              saleStaffId: by,
              withoutStaff: !by,
              createdAt,
            })),
          },
          ...more,
        },
      });
    };
    const customerId = await client('Maria');
    await sell(735, 'cash', null, [{ name: 'Olejek', price: 4501, cost: 2000, quantity: 2 }]);
    await sell(
      880,
      'blik',
      null,
      [
        { name: 'Pasta matowa', price: 12000, cost: 5000 },
        { name: 'Szczotka', price: 1999 },
      ],
      { customerId },
    );
    await sell(900, 'card', nazar, [{ name: 'Glina', price: 8001, cost: 3000 }], { customerId });
    await sell(910, 'cash', null, [{ name: 'Oddane', price: 7777 }], {
      cancelledAt: new Date(),
      cancelledByUserId: owner.userId,
    });

    const report = await reportOf();
    expectWhole(report);
    expect(report.net).toEqual(await get('day-net'));
    const salon = 9002 + 13999;
    expect(report.revenueGrosze).toBe(before.revenueGrosze + salon + 8001);
    expect(report.sale!.revenueGrosze).toBe(before.sale!.revenueGrosze + salon);
    expect([report.clients, report.services]).toEqual([before.clients, before.services]);
    const was = byMethod([before]);
    expect(byMethod([report])).toEqual({
      ...was,
      cash: was.cash! + 9002,
      blik: was.blik! + 13999,
      card: was.card! + 8001,
    });
    // Nobody but Nazar changed.
    const others = (r: DayReport) => r.staff.filter((p) => p.id !== nazar);
    expect(others(report)).toEqual(others(before));
    const of = (r: DayReport) => r.staff.find((p) => p.id === nazar)!;
    expect(of(report).revenueGrosze).toBe(of(before).revenueGrosze + 8001);
    expect(of(report).productCommissionGrosze).toBeGreaterThan(of(before).productCommissionGrosze);
    const credited = { source: 'counter', customer: 'Maria', visitId: null, methods: ['card'] };
    expect(of(report).rows.at(-1)).toMatchObject({ ...credited, amountGrosze: 8001 });
    const counter = report.sale!.rows.filter((r) => r.source === 'counter');
    expect(counter.map((r) => [r.time, r.items[0], r.amountGrosze, r.customer, r.methods])).toEqual(
      [
        ['12:15', { name: 'Olejek', quantity: 2 }, 9002, null, ['cash']],
        ['14:40', { name: 'Pasta matowa', quantity: 1 }, 12000, 'Maria', ['blik']],
        ['14:40', { name: 'Szczotka', quantity: 1 }, 1999, 'Maria', ['blik']],
      ],
    );

    // The till counts the same money. What it cannot know: vouchers, bonuses, no method given.
    const till = await get('till-close');
    const inTill: Record<string, number> = { cash: till.visitsCashGrosze };
    for (const p of till.otherPayments) inTill[p.method] = p.totalGrosze;
    inTill.other! -= report.net!.deliveryFeesGrosze;
    const { voucher, bonus, unknown, ...money } = byMethod([report]);
    expect(money).toEqual(inTill);
    expect(sum([voucher!, bonus!, unknown!]) + sum(Object.values(inTill))).toBe(
      report.revenueGrosze,
    );
    // So does the list of the day's sales without a visit; it adds the delivery to an order.
    const { sales, totalGrosze } = (
      await ctx.http().get(`${base}/day-sales`).query({ date }).set(owner.auth).expect(200)
    ).body;
    expect(sales).toHaveLength(5);
    const withoutVisit = report.sale!.rows.filter((r) => r.source !== 'visit');
    expect(totalGrosze - report.net!.deliveryFeesGrosze).toBe(
      sum(withoutVisit.map((r) => r.amountGrosze)) + 8001,
    );

    // The specialist: only the sale credited to them, and not the name of somebody else's client.
    const own = await reportOf(user.auth);
    expectWhole(own);
    expect(own.sale).toBeNull();
    expect(own.revenueGrosze).toBe(of(report).revenueGrosze);
    expect(own.staff[0]!.rows.at(-1)).toMatchObject({ ...credited, customer: null });
    expect(JSON.stringify(own)).not.toMatch(/Maria|Pasta matowa|Oddane/);
  });

  it('adds up without VAT, with the percent from the price without VAT, and on an empty day', async () => {
    await mixedDay();
    const plain = await reportOf();
    expectWhole(plain);
    expect(plain.sale!.vatGrosze).toBeNull();
    await vat({ serviceCommissionBase: 'net', productCommissionBase: 'net' });
    expectWhole(await reportOf());
    const empty = await reportOf(owner.auth, addDays(date, 1));
    expect(empty).toMatchObject({ clients: 0, services: 0, revenueGrosze: 0, staff: [] });
    expect(empty.sale).toBeNull();
  });

  it('keeps VAT, purchase costs and the net from a manager', async () => {
    await vat();
    await mixedDay();
    const manager = await join('manager');
    const report = await reportOf(manager.auth);
    expectWhole(report);
    expect(report.net).toBeNull();
    for (const part of [...report.staff, report.sale!])
      expect(part).toMatchObject({
        vatGrosze: null,
        purchaseCostGrosze: null,
        productsWithoutCost: null,
        netGrosze: null,
      });
    const { revenueGrosze, staff } = await reportOf();
    expect(report.revenueGrosze).toBe(revenueGrosze);
    expect(report.staff.map((p) => p.commissionGrosze)).toEqual(
      staff.map((p) => p.commissionGrosze),
    );
  });

  it('gives a specialist their own day only', async () => {
    await vat();
    const { nazar } = await mixedDay();
    const user = await join('staff', { viewOwnEarnings: true });
    await ctx.prisma.staffMember.update({ where: { id: nazar }, data: { userId: user.userId } });
    const all = await reportOf();
    const own = await reportOf(user.auth);
    const mine = all.staff.find((p) => p.id === nazar)!;
    expect(own).toMatchObject({
      scope: 'own',
      clients: 3,
      services: 3,
      revenueGrosze: mine.revenueGrosze,
      payments: mine.payments,
      sale: null,
      net: null,
    });
    const [pasta, ...rest] = mine.rows;
    expect(own.staff).toEqual([
      {
        ...mine,
        vatGrosze: null,
        purchaseCostGrosze: null,
        productsWithoutCost: null,
        netGrosze: null,
        // Sold at a colleague's visit, which this specialist sees in the calendar only.
        rows: [{ ...pasta, visitId: null, customer: null }, ...rest],
      },
    ]);
    expect(JSON.stringify(own)).not.toContain('Ilian');

    const seeing = await join('staff', { viewOwnEarnings: true, manageAllAppointments: true });
    await ctx.prisma.staffMember.update({ where: { id: nazar }, data: { userId: seeing.userId } });
    expect((await reportOf(seeing.auth)).staff[0]!.rows).toEqual(mine.rows);
  });

  it('refuses a specialist without the right to earnings, and strangers', async () => {
    const url = `${base}/reports/day-report`;
    const plain = await join('staff', { viewOwnEarnings: false });
    await ctx.http().get(url).query({ date }).set(plain.auth).expect(403);
    const stranger = await signUp(ctx, 'stranger@example.com');
    const res = await ctx.http().get(url).query({ date }).set(stranger.auth);
    expect([403, 404]).toContain(res.status);
    await ctx.http().get(url).query({ date }).expect(401);
    await ctx.http().get(url).query({ date: 'today' }).set(owner.auth).expect(400);
  });

  it('says who settled the day and when, only where specialists settle', async () => {
    const [ilian, nazar] = [await person('Ilian'), await person('Nazar')];
    await visit(ilian, 0);
    await visit(nazar, 0, { sales: [{ price: 1000, by: null }] });
    expect((await reportOf()).staff.map((p) => p.settled)).toEqual([null, null]);
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'reminder' },
    });
    const day = await get('settlement');
    await ctx
      .http()
      .put(`${base}/reports/settlement`)
      .set(owner.auth)
      .send({ date, staffId: ilian, snapshot: day.staff[0].snapshot })
      .expect((res) => expect(res.status).toBeLessThan(300));
    await ctx.prisma.shiftSettlement.updateMany({
      data: { settledAt: new Date(zonedToInstant(addDays(date, 1), 38, tz)) },
    });
    const report = await reportOf();
    expect(report.settles).toBe(true);
    expect(report.staff.map((p) => [p.settled, p.settledAt])).toEqual([
      [true, '00:38'],
      [false, null],
    ]);
  });
});

describe('the arithmetic', () => {
  it('uses up every part of a bill once, cash first', () => {
    const parts = [
      { method: 'card' as const, amount: 700 },
      { method: 'cash' as const, amount: 300 },
    ];
    expect(spreadParts(parts, [200, 0, 800])).toEqual([
      [{ method: 'cash', amount: 200 }],
      [],
      [
        { method: 'cash', amount: 100 },
        { method: 'card', amount: 700 },
      ],
    ]);
  });

  it('takes a sale over the counter from its method alone', async () => {
    const line: DayLine = {
      kind: 'product',
      id: 'sale',
      name: 'Olejek',
      quantity: 2,
      at: 1,
      time: '12:15',
      staff: null,
      methods: ['blik'],
      gross: 9000,
      base: 9000,
      cost: null,
    };
    const { sale } = dayReport({
      summary: { date, scope: 'location', staff: [], payments: [], totalGrosze: 9000 } as never,
      lines: [line, { ...line, id: 'known', from: { kind: 'counter', customerName: 'Ewa' } }],
      pays: [],
      stepped: new Set(),
      rules: (await vatHistory(ctx.prisma, locationId))(date),
      currency: 'PLN',
      settles: false,
      net: null,
      open: [],
      hidden: () => false,
    });
    expect(sale).toMatchObject({
      quantity: 4,
      revenueGrosze: 18000,
      payments: [{ method: 'blik', amountGrosze: 18000 }],
      rows: [
        { source: 'counter', customer: 'Ewa', visitId: null },
        { source: 'counter', customer: null, amountGrosze: 9000, methods: ['blik'] },
      ],
    });
  });
});

it.each(['2026-03-29', '2026-10-25'])(
  'takes the first and the last visit of a day with a clock change: %s',
  async (day) => {
    const staffId = await person('Olga');
    const index = (minute: number) => (minute - 8 * 60) / 30;
    const own = [
      await visit(staffId, index(0), { day }),
      await visit(staffId, index(23 * 60 + 30), { day }),
    ];
    await visit(staffId, index(23 * 60 + 30), { day: addDays(day, -1) });
    await visit(staffId, index(0), { day: addDays(day, 1) });
    const report = await reportOf(owner.auth, day);
    expectWhole(report);
    expect(report.staff[0]!.rows.map((row) => [row.visitId, row.time])).toEqual([
      [own[0]!.id, '00:00'],
      [own[1]!.id, '23:30'],
    ]);
  },
);
