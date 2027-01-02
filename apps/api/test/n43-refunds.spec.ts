import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AppointmentWriter } from '../src/booking/appointment-writer';
import { addDays } from '../src/scheduling/time';
import { at, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
const today = dayAhead(0);
const previous = addDays(today.slice(0, 7) + '-01', -1);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  await ctx.prisma.staffMember.update({
    where: { id: salon.staffId },
    data: { commissionPermille: 400 },
  });
});

async function visit(date = previous) {
  const startAt = new Date(at(date, 0));
  const endAt = new Date(at(date, 0, 30));
  return ctx.prisma.appointment.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staffId,
      serviceId: salon.serviceId,
      startAt,
      endAt,
      blockedUntil: endAt,
      durationMinutes: 30,
      bufferMinutes: 0,
      source: 'manual',
      status: 'completed',
      priceGrosze: 8000,
      discountGrosze: 500,
      paidAt: startAt,
      paymentMethod: 'cash',
    },
  });
}
const reason = 'Błędna kwota';
const refund = (v: { id: string; version: number }, user = salon.owner) =>
  ctx
    .http()
    .post(salon.base + '/appointments/' + v.id + '/payment')
    .set(user.auth)
    .send({ version: v.version, paid: false, reason });
const report = async (date: string) =>
  (
    await ctx
      .http()
      .get(salon.base + '/reports')
      .query({ from: date.slice(0, 7) + '-01', to: date })
      .set(salon.owner.auth)
      .expect(200)
  ).body;

it('keeps 7500 revenue and 3000 payout in the visit month and posts -7500 today', async () => {
  const v = await visit();
  const before = await report(previous);
  expect(before.totals.revenueGrosze).toBe(7500);
  expect(before.payouts[0].payoutGrosze).toBe(3000);
  await refund(v).expect(200);
  const past = await report(previous);
  expect.soft(past.totals.revenueGrosze).toBe(7500);
  expect.soft(past.payouts[0].payoutGrosze).toBe(3000);
  expect.soft((await report(today)).totals.revenueGrosze).toBe(-7500);
});

const day = async (date: string, path = 'day-report') =>
  (
    await ctx
      .http()
      .get(salon.base + '/reports/' + path)
      .query({ date })
      .set(salon.owner.auth)
      .expect(200)
  ).body;

it('records the actual actor and reason once across concurrent requests, stale retries and a fresh no-op', async () => {
  const v = await visit();
  const results = await Promise.all([refund(v), refund(v)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await refund(v).expect(409);
  await refund({ ...v, version: v.version + 1 }).expect(200);
  await ctx.prisma.user.update({ where: { id: salon.owner.userId }, data: { name: 'New name' } });
  const current = await report(today);
  expect(current.paymentCorrections).toMatchObject([
    { appointmentId: v.id, reason, actorName: 'Olga Owner', amountGrosze: -7500 },
  ]);
  expect(current.totals).toMatchObject({ visits: 0, paid: 0, revenueGrosze: -7500 });
  expect(current.days.at(-1).revenueGrosze).toBe(-7500);
  expect(current.ownerEarningsGrosze).toBe(-7500);
  expect(current.payouts).toEqual([]);
  expect(await day(previous)).toMatchObject({
    services: 1,
    revenueGrosze: 7500,
    commissionGrosze: 3000,
  });
  expect(await day(today)).toMatchObject({
    services: 0,
    revenueGrosze: -7500,
    commissionGrosze: 0,
    net: { netGrosze: -7500 },
  });
  expect(await day(previous, 'till-close')).toMatchObject({ expectedCashGrosze: 7500 });
  expect(await day(today, 'till-close')).toMatchObject({ expectedCashGrosze: -7500 });
});

it('requires a nonblank reason for a prior month and ignores a forged name', async () => {
  const v = await visit();
  const post = (reason?: string) =>
    ctx
      .http()
      .post(salon.base + '/appointments/' + v.id + '/payment')
      .set(salon.manager.auth)
      .send({ paid: false, version: v.version, reason, actorName: 'Fake' });
  await post().expect(400);
  await post('   ').expect(400);
  await post('x'.repeat(301)).expect(400);
  expect(await ctx.prisma.visitPaymentCorrection.count()).toBe(0);
  await post('  Korekta  ').expect(200);
  expect(await ctx.prisma.visitPaymentCorrection.findMany()).toMatchObject([
    { actorUserId: salon.manager.userId, actorName: 'Marek', reason: 'Korekta' },
  ]);
  const managed = await ctx
    .http()
    .get(salon.base + '/reports')
    .query({ from: today, to: today })
    .set(salon.manager.auth)
    .expect(200);
  expect(managed.body).not.toHaveProperty('paymentCorrections');
});

it('leaves the same-day undo unchanged', async () => {
  const v = await visit(today);
  await ctx
    .http()
    .post(salon.base + '/appointments/' + v.id + '/payment')
    .set(salon.owner.auth)
    .send({ paid: false, version: v.version })
    .expect(200);
  expect(await ctx.prisma.visitPaymentCorrection.count()).toBe(0);
  expect((await report(today)).totals.revenueGrosze).toBe(0);
  expect((await day(today, 'till-close')).expectedCashGrosze).toBe(0);
});

it('preserves the original bill and offsets a refund with a new payment without paying twice', async () => {
  const v = await visit();
  const { body } = await refund(v).expect(200);
  await ctx
    .http()
    .post(salon.base + '/appointments/' + v.id + '/payment')
    .set(salon.owner.auth)
    .send({ paid: true, version: body.version, method: 'card' })
    .expect(200);
  await refund(v).expect(409);
  expect((await report(previous)).payouts[0].payoutGrosze).toBe(3000);
  expect((await report(today)).totals.revenueGrosze).toBe(0);
  expect(await day(today, 'till-close')).toMatchObject({
    expectedCashGrosze: -7500,
    otherPayments: [{ method: 'card', totalGrosze: 7500 }],
  });
  expect((await day(today)).net.netGrosze).toBe(0);
});

it('uses the same correction when a paid appointment is marked as a no-show', async () => {
  const v = await visit();
  await ctx
    .http()
    .post(salon.base + '/appointments/' + v.id + '/status')
    .set(salon.manager.auth)
    .send({ version: v.version, status: 'no_show' })
    .expect(200);
  expect((await report(previous)).payouts[0].payoutGrosze).toBe(3000);
  expect((await report(today)).paymentCorrections).toMatchObject([
    { actorName: 'Marek', reason: 'no_show', amountGrosze: -7500 },
  ]);
});

it('preserves checkout discount, split payment and tips while reversing the service and products', async () => {
  const v = await visit();
  await ctx.prisma.appointment.update({
    where: { id: v.id },
    data: {
      paymentMethod: 'card',
      checkoutMethod: 'mixed',
      checkoutServices: [],
      splitCashGrosze: 3000,
      checkoutDiscountGrosze: 500,
      tipGrosze: 500,
      tipMethod: 'card',
      productSales: {
        create: { locationId: salon.locationId, name: 'Wax', unitPriceGrosze: 1250, quantity: 2 },
      },
    },
  });
  await refund(v).expect(200);
  const old = await report(previous);
  expect(old.payouts[0].payoutGrosze).toBe(3500);
  expect(old.totals.revenueGrosze).toBe(7500);
  expect(old.products.totalGrosze).toBe(2500);
  expect(await day(previous, 'till-close')).toMatchObject({
    expectedCashGrosze: 3000,
    otherPayments: [{ method: 'card', totalGrosze: 7500 }],
  });
  expect(await day(today, 'till-close')).toMatchObject({
    expectedCashGrosze: -3000,
    otherPayments: [{ method: 'card', totalGrosze: -7500 }],
  });
  expect(await day(today)).toMatchObject({
    revenueGrosze: -10000,
    productsGrosze: -2500,
    servicesGrosze: -7500,
  });
  expect((await report(today)).ownerEarningsGrosze).toBe(-10000);
});

it.each(['reception', 'specialist'] as const)(
  'checks the %s permissions on the server',
  async (staffAccess) => {
    const v = await visit();
    const where = {
      userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId },
    };
    await ctx.prisma.membership.update({
      where,
      data: {
        staffAccess,
        locations: { create: { locationId: salon.locationId } },
        permissionOverrides: { changeOwnAppointments: false },
      },
    });
    if (staffAccess === 'specialist') {
      await refund(v, salon.kasia).expect(403);
      await ctx.prisma.membership.update({
        where,
        data: { permissionOverrides: { changeOwnAppointments: true } },
      });
    }
    await refund(v, salon.kasia).expect(200);
    expect(await ctx.prisma.visitPaymentCorrection.findMany()).toMatchObject([
      { actorName: 'Kasia' },
    ]);
  },
);

it('rejects a different branch, another organization and a removed team member', async () => {
  const v = await visit();
  const other = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(salon.owner.auth)
    .send({ ...LOCATION, name: 'Studio B' })
    .expect(201);
  await ctx.prisma.membershipLocation.updateMany({
    where: { membership: { userId: salon.manager.userId } },
    data: { locationId: other.body.id },
  });
  await refund(v, salon.manager).expect(404);
  const outsider = await signUp(ctx, 'another@example.com');
  await createOrgWithLocation(ctx, outsider, 'Other');
  await refund(v, outsider).expect(404);
  await ctx.prisma.membership.deleteMany({ where: { userId: salon.manager.userId } });
  await refund(v, salon.manager).expect(404);
  expect(await ctx.prisma.visitPaymentCorrection.count()).toBe(0);
  expect((await report(previous)).totals.revenueGrosze).toBe(7500);
});

it('keeps voucher redemption and bonuses in the original month and refunds only cash tender at the till', async () => {
  const v = await visit();
  await ctx.prisma.appointment.update({
    where: { id: v.id },
    data: { checkoutMethod: 'cash', checkoutServices: [], bonusServiceGrosze: 1000 },
  });
  const voucher = await ctx.prisma.giftVoucher.create({
    data: {
      locationId: salon.locationId,
      code: 'GGGGGGGG',
      amountGrosze: 4000,
      balanceGrosze: 0,
      createdAt: v.startAt,
      uses: {
        create: { appointmentId: v.id, amountGrosze: 4000, checkout: true, createdAt: v.startAt },
      },
    },
  });
  await refund(v).expect(200);
  expect((await report(previous)).giftVouchers).toMatchObject({ payments: 1, paidGrosze: 4000 });
  expect((await report(today)).giftVouchers.paidGrosze).toBe(-4000);
  expect(await ctx.prisma.giftVoucher.findUnique({ where: { id: voucher.id } })).toMatchObject({
    balanceGrosze: 4000,
  });
  expect(await day(previous, 'till-close')).toMatchObject({
    bonusesGrosze: 1000,
    expectedCashGrosze: 2500,
  });
  expect(await day(today, 'till-close')).toMatchObject({
    bonusesGrosze: -1000,
    expectedCashGrosze: -2500,
  });
});

it('does not change another payout when a refund would move a specialist below a monthly threshold', async () => {
  const v = await visit(addDays(previous, -1));
  await visit();
  await ctx.prisma
    .$executeRaw`INSERT INTO payroll.staff_rate_step (staff_id, from_month, from_grosze, permille, whole_month)
 VALUES (${salon.staffId}::uuid, ${previous.slice(0, 7)}, 0, 400, true),(${salon.staffId}::uuid, ${previous.slice(0, 7)}, 10000, 500, true)`;
  const before = await day(previous);
  expect(before.commissionGrosze).toBe(4500);
  await refund(v).expect(200);
  expect((await report(previous)).payouts[0].payoutGrosze).toBe(7500);
  expect((await day(previous)).commissionGrosze).toBe(4500);
});

it('rolls back the refund with the visit when the history cannot be written', async () => {
  const v = await visit();
  const event = vi
    .spyOn(ctx.app.get(AppointmentWriter), 'event')
    .mockRejectedValueOnce(new Error('Failed to write history'));
  try {
    await refund(v).expect(500);
  } finally {
    event.mockRestore();
  }
  expect(await ctx.prisma.visitPaymentCorrection.count()).toBe(0);
  expect(await ctx.prisma.appointment.findUnique({ where: { id: v.id } })).toMatchObject({
    version: v.version,
    paidAt: v.paidAt,
  });
  await refund(v).expect(200);
  expect(await ctx.prisma.visitPaymentCorrection.count()).toBe(1);
});

it('uses the salon month even when UTC is still on the previous day', async () => {
  const v = await visit();
  // Warsaw has already crossed midnight while UTC is still in the visit month.
  const first = addDays(previous, 1);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(at(first, 0, 10)) });
  try {
    await refund(v).expect(200);
    expect((await day(first)).revenueGrosze).toBe(-7500);
    expect((await day(previous)).revenueGrosze).toBe(7500);
  } finally {
    vi.useRealTimers();
  }
});

it('takes the sales tax of the USA back on the day of the refund and keeps it in the visit month', async () => {
  await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { country: 'US' } });
  const v = await visit();
  // 75.00 with 6.00 of tax: 50.00 in cash, the rest by card.
  await ctx.prisma.appointment.update({
    where: { id: v.id },
    data: {
      paymentMethod: 'card',
      splitCashGrosze: 5000,
      serviceTaxGrosze: 600,
      serviceTaxRate: 8000,
    },
  });
  const tax = async (date: string) => (await report(date)).salesTax.totalGrosze;
  const tills = async (date: string) => {
    const till = await day(date, 'till-close');
    return { cash: till.expectedCashGrosze, tax: (await day(date)).salesTaxGrosze };
  };
  const before = { tax: await tax(previous), till: await tills(previous) };
  expect(before).toEqual({ tax: 600, till: { cash: 5000, tax: 600 } });
  await refund(v).expect(200);
  expect(await tax(previous)).toBe(600);
  expect(await tills(previous)).toEqual(before.till);
  expect(await tax(today)).toBe(-600);
  expect(await tills(today)).toEqual({ cash: -5000, tax: -600 });
  expect((await report(today)).totals.revenueGrosze).toBe(-7500);
});
