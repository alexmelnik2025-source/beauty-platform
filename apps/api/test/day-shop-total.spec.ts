import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';

let ctx: TestContext, owner: SignedInUser, staff: SignedInUser;
let orgId: string, locationId: string, base: string, staffId: string, serviceId: string;
const tz = 'Europe/Warsaw';
const today = localToday(Date.now(), tz);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  staff = await signUp(ctx, 'staff@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(base + '/services')
    .set(owner.auth)
    .send({ name: 'Combo', durationMinutes: 30, priceGrosze: 12000 })
    .expect(201);
  serviceId = service.body.id;
  const person = await ctx
    .http()
    .post(base + '/staff')
    .set(owner.auth)
    .send({ displayName: 'Anna', serviceIds: [serviceId] })
    .expect(201);
  staffId = person.body.id;
  await ctx.prisma.staffMember.update({
    where: { id: staffId },
    data: { userId: staff.userId, commissionPermille: 500, productCommissionPermille: 100 },
  });
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      role: 'staff',
      staffAccess: 'specialist_pro',
      userId: staff.userId,
      permissionOverrides: { viewOwnEarnings: true, manageShop: true },
      locations: { create: { locationId } },
    },
  });
});

/** A paid visit: 120 zł for the service and 30 zł for a product sold at it. */
async function paidVisit(date: string, hour = 12) {
  const startAt = new Date(zonedToInstant(date, hour * 60, tz));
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
      priceGrosze: 12000,
      paidAt: endAt,
      paymentMethod: 'cash',
      productSales: {
        create: { locationId, name: 'Wosk', quantity: 1, unitPriceGrosze: 3000 },
      },
    },
  });
}

/** An order of two pieces at 57,35 zł, as in the live run: 114,70 zł. */
async function order(courier = false, at = locationId) {
  const product = await ctx.prisma.product.create({
    data: { locationId: at, name: 'Pomada', priceGrosze: 5735, stockQuantity: 10 },
  });
  return ctx.prisma.shopOrder.create({
    data: {
      locationId: at,
      tokenHash: crypto.randomUUID(),
      status: courier ? 'shipped' : 'accepted',
      pickupAt: courier ? null : new Date(),
      name: 'Anna',
      email: 'client@example.org',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: courier ? 1500 : 0,
      totalGrosze: 11470 + (courier ? 1500 : 0),
      items: {
        create: { productId: product.id, name: 'Pomada', unitPriceGrosze: 5735, quantity: 2 },
      },
    },
  });
}
const change = (id: string, status: string, auth = owner.auth, url = base) =>
  ctx.http().post(`${url}/shop/orders/${id}/status`).set(auth).send({ status });

/** Moves a hand-over to another moment, with the sale it wrote. */
async function handedAt(id: string, at: Date) {
  await ctx.prisma.shopOrder.update({ where: { id }, data: { deliveredAt: at } });
  await ctx.prisma.productSale.updateMany({
    where: { orderItem: { orderId: id } },
    data: { createdAt: at },
  });
}

const get = async (path: string, query: object, auth = owner.auth, url = base) =>
  (await ctx.http().get(`${url}/reports${path}`).query(query).set(auth).expect(200)).body;
const summaryOf = (date: string, auth = owner.auth, url = base) =>
  get('/day-summary', { date }, auth, url);
async function tillOf(date: string, url = base) {
  const till = await get('/till-close', { date }, owner.auth, url);
  const payments: { method: string; amountGrosze: number }[] = till.otherPayments.map(
    (p: { method: string; totalGrosze: number }) => ({
      method: p.method,
      amountGrosze: p.totalGrosze,
    }),
  );
  if (till.visitsCashGrosze)
    payments.unshift({ method: 'cash', amountGrosze: till.visitsCashGrosze });
  return { total: payments.reduce((sum, p) => sum + p.amountGrosze, 0), payments };
}

describe('shop orders in the total of the day', () => {
  it('counts an order handed over today once, as the till does, and gives nobody a commission', async () => {
    await paidVisit(today);
    const before = await summaryOf(today);
    const own = await summaryOf(today, staff.auth);
    const handed = await order();
    // Waiting orders are not money yet, cancelled ones never are.
    await change((await order()).id, 'cancelled').expect(200);
    await order();
    expect(await summaryOf(today)).toEqual(before);

    // Handed over by the specialist.
    await change(handed.id, 'delivered', staff.auth).expect(200);
    const summary = await summaryOf(today);
    const till = await tillOf(today);
    expect(till.total).toBe(15000 + 11470);
    expect(summary.totalGrosze).toBe(till.total);
    expect(summary.payments).toEqual(till.payments);
    expect(summary).toMatchObject({
      unassignedProductsGrosze: 11470,
      ownerShareGrosze: before.ownerShareGrosze + 11470,
    });
    expect(summary.staff).toEqual(before.staff);
    expect(await summaryOf(today, staff.auth)).toEqual(own);

    const report = await get('', { from: today, to: today });
    expect(report.totals.revenueGrosze + report.products.totalGrosze).toBe(till.total);
    expect(report.payouts).toMatchObject([{ staffId, productsGrosze: 3000 }]);
  });

  it('counts the products of a courier order; what the courier collected also has the delivery', async () => {
    await change((await order(true)).id, 'delivered').expect(200);
    const summary = await summaryOf(today);
    expect(summary).toMatchObject({
      staff: [],
      unassignedProductsGrosze: 11470,
      ownerShareGrosze: 11470,
      totalGrosze: 12970,
    });
    expect(summary.payments).toEqual((await tillOf(today)).payments);
  });

  it('puts the hand-over on the day of the location, also when the clocks change', async () => {
    // 25 October 2026 has 25 hours in Warsaw, 29 March has 23.
    for (const [day, next] of [
      ['2026-10-25', '2026-10-26'],
      ['2026-03-29', '2026-03-30'],
    ] as const) {
      const late = await order();
      const early = await order();
      await change(late.id, 'delivered').expect(200);
      await change(early.id, 'delivered').expect(200);
      const midnight = zonedToInstant(next, 0, tz);
      await handedAt(late.id, new Date(midnight - 1));
      await handedAt(early.id, new Date(midnight));
      for (const date of [day, next]) {
        expect((await summaryOf(date)).totalGrosze).toBe(11470);
        expect((await tillOf(date)).total).toBe(11470);
        const report = await get('', { from: date, to: date });
        expect(report.products.totalGrosze).toBe(11470);
      }
    }
  });

  it('keeps the orders of a second location apart, in its own time zone', async () => {
    const other = await createOrgWithLocation(ctx, owner, 'Second');
    const url = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
    await ctx.prisma.location.update({
      where: { id: other.locationId },
      data: { timezone: 'Europe/London' },
    });
    // 00:30 on the 11th in Warsaw is still 23:30 on the 10th in London.
    const at = new Date(zonedToInstant('2026-12-11', 30, tz));
    const here = await order();
    const there = await order(false, other.locationId);
    await change(here.id, 'delivered').expect(200);
    await change(there.id, 'delivered', owner.auth, url).expect(200);
    await handedAt(here.id, at);
    await handedAt(there.id, at);
    for (const [date, one, two] of [
      ['2026-12-10', 0, 11470],
      ['2026-12-11', 11470, 0],
    ] as const) {
      expect((await summaryOf(date)).totalGrosze).toBe(one);
      expect((await tillOf(date)).total).toBe(one);
      expect((await summaryOf(date, owner.auth, url)).totalGrosze).toBe(two);
      expect((await tillOf(date, url)).total).toBe(two);
    }
  });

  it('dates the sale by the same moment as the order, so the report and the till share the day', async () => {
    const { id } = await order();
    await change(id, 'delivered').expect(200);
    const row = await ctx.prisma.shopOrder.findUniqueOrThrow({
      where: { id },
      include: { items: { include: { sale: true } } },
    });
    expect(row.items[0]!.sale!.createdAt).toEqual(row.deliveredAt);
  });

  it('is in the products of a controlled day, but not in the settlement of a specialist', async () => {
    await paidVisit(today);
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'required', countCash: true },
    });
    const before = await get('/settlement', { date: today });
    const own = await get('/settlement', { date: today }, staff.auth);
    const { id } = await order();
    await change(id, 'delivered').expect(200);
    expect(await get('/settlement', { date: today })).toEqual({
      ...before,
      productsGrosze: before.productsGrosze + 11470,
    });
    expect(await get('/settlement', { date: today }, staff.auth)).toEqual(own);

    // The owner reads yesterday another way, to unlock shifts.
    const yesterday = addDays(today, -1);
    await handedAt(id, new Date(zonedToInstant(yesterday, 12 * 60, tz)));
    expect((await get('/settlement', { date: yesterday })).productsGrosze).toBe(11470);
    expect(await get('/settlement', { date: today })).toEqual(before);
  });
});

it.each(['cash', 'card', 'blik', 'transfer', 'other'])(
  'N40 counts pickup paid by %s once at handover',
  async (method) => {
    const { id } = await order();
    const hand = () =>
      ctx
        .http()
        .post(`${base}/shop/orders/${id}/status`)
        .set(staff.auth)
        .send({ status: 'delivered', pickupPaymentMethod: method });
    const results = await Promise.all([hand(), hand()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.prisma.productSale.count()).toBe(1);
    const sales = await ctx
      .http()
      .get(`${base}/day-sales`)
      .query({ date: today })
      .set(owner.auth)
      .expect(200);
    expect(sales.body.sales).toMatchObject([{ id, paymentMethod: method, totalGrosze: 11470 }]);
    const payments = [{ method, amountGrosze: 11470 }];
    expect(await tillOf(today)).toEqual({ total: 11470, payments });
    expect(await summaryOf(today)).toMatchObject({ totalGrosze: 11470, payments });
    const drawer = await get('/till-close', { date: today });
    expect(drawer.expectedCashGrosze).toBe(method === 'cash' ? 11470 : 0);
    expect((await get('/till-close', { date: addDays(today, 1) })).unclosedDay).toBe(
      method === 'cash' ? today : null,
    );
  },
);

it('N40 leaves pickups without a recorded method under other and rejects pickup tender for a courier', async () => {
  const courier = await order(true);
  const pickup = await order();
  const post = (id: string, method: string) =>
    ctx
      .http()
      .post(`${base}/shop/orders/${id}/status`)
      .set(owner.auth)
      .send({ status: 'delivered', pickupPaymentMethod: method });
  await post(courier.id, 'cash').expect(400);
  await post(pickup.id, 'invalid').expect(400);
  expect(await ctx.prisma.productSale.count()).toBe(0);
  await change(pickup.id, 'delivered').expect(200);
  expect(await tillOf(today)).toEqual({
    total: 11470,
    payments: [{ method: 'other', amountGrosze: 11470 }],
  });
});

it('N42: agrees on paid turnover and outstanding payouts for the day, month, cabinet and statement', async () => {
  const cash = await paidVisit(today, 10);
  const card = await paidVisit(today, 11);
  const open = await paidVisit(today, 12);
  await ctx.prisma.appointment.update({
    where: { id: cash.id },
    data: { discountGrosze: 1000, bonusServiceGrosze: 500, tipMethod: 'cash', tipGrosze: 2000 },
  });
  await ctx.prisma.appointment.update({
    where: { id: card.id },
    data: { paymentMethod: 'card', tipMethod: 'card', tipGrosze: 750 },
  });
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code: 'TESTCARD',
      amountGrosze: 5000,
      balanceGrosze: 3000,
      uses: { create: { appointmentId: card.id, amountGrosze: 2000 } },
    },
  });
  await ctx.prisma.appointment.update({
    where: { id: open.id },
    data: { paidAt: null, paymentMethod: null },
  });
  await change((await order(true)).id, 'delivered').expect(200);

  const day = await get('/day-report', { date: today });
  // Two paid services, two products and one order. No shipping, voucher sale or tips.
  expect(day).toMatchObject({
    revenueGrosze: 40470,
    servicesGrosze: 23000,
    productsGrosze: 17470,
    staff: [{ id: staffId, commissionGrosze: 12100, tipsGrosze: 2750, payoutGrosze: 12850 }],
  });
  const month = today.slice(0, 7);
  const period = { from: month + '-01', to: today };
  const report = await get('', period);
  expect(report.tips.totalGrosze).toBe(2750);
  expect(report.bonusPayment).toMatchObject({ serviceGrosze: 500 });
  expect(report.giftVouchers).toMatchObject({
    sold: 1,
    paidGrosze: 2000,
    activeBalanceGrosze: 3000,
  });
  expect.soft(report.products.totalGrosze).toBe(17470);
  const csv = await ctx
    .http()
    .get(base + '/reports/products-csv')
    .query({ ...period, locale: 'en' })
    .set(owner.auth)
    .expect(200);
  expect(csv.text).toContain(';4;;174.70;');
  expect.soft(report.amounts).toEqual({
    turnoverGrosze: day.revenueGrosze,
    commissionsGrosze: 12100,
    tipsDueGrosze: 750,
    payoutGrosze: day.staff[0].payoutGrosze,
  });
  const expected = {
    revenueGrosze: 23000,
    commissionGrosze: 11500,
    productsGrosze: 6000,
    productCommissionGrosze: 600,
    tipsGrosze: 750,
    payoutGrosze: 12850,
  };
  expect.soft(report.payouts).toMatchObject([expected]);
  const own = await get('', period, staff.auth);
  expect.soft(own.payouts).toMatchObject([expected]);
  expect(own.amounts).toEqual({ ...report.amounts, turnoverGrosze: 29000 });
  const statement = await ctx
    .http()
    .get(base + '/my-statement')
    .query({ month })
    .set(staff.auth)
    .expect(200);
  expect.soft(statement.body).toMatchObject(expected);
});

it('N42: the cabinet payout breakdown excludes cash and tips already handed over', async () => {
  for (const [hour, tipMethod, tipPaidOut, tipGrosze] of [
    [10, 'cash', false, 2000],
    [11, 'card', true, 500],
    [12, 'card', false, 750],
  ] as const) {
    const { id } = await paidVisit(today, hour);
    await ctx.prisma.appointment.update({
      where: { id },
      data: { tipMethod, tipPaidOut, tipGrosze },
    });
  }
  const report = await get('', { from: today, to: today });
  expect(report.tips.totalGrosze).toBe(3250);
  expect(report.payouts[0].payoutGrosze).toBe(19650);
  expect(report.amounts).toMatchObject({
    commissionsGrosze: 18900,
    tipsDueGrosze: 750,
    payoutGrosze: 19650,
  });
});
