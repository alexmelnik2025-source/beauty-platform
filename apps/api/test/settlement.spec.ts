import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import {
  createTestApp,
  resetState,
  createOrgWithLocation,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { localToday, zonedToInstant } from '../src/scheduling/time';
import { settlementSchema, type DaySettlement } from '../src/reports/settlement';

let ctx: TestContext, owner: SignedInUser, staff: SignedInUser, manager: SignedInUser;
let locationId: string, base: string, serviceId: string, anna: string, ola: string;
const tz = 'Europe/Warsaw';
const date = localToday(Date.now(), tz);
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
  manager = await signUp(ctx, 'manager@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Studio');
  locationId = org.locationId;
  base = `/v1/organizations/${org.orgId}/locations/${locationId}`;
  for (const [role, user] of [
    ['staff', staff],
    ['manager', manager],
  ] as const) {
    await ctx.prisma.membership.create({
      data: {
        organizationId: org.orgId,
        role,
        userId: user.userId,
        locations: { create: { locationId } },
      },
    });
  }
  serviceId = (
    await ctx
      .http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ name: 'Combo', durationMinutes: 30, priceGrosze: 12000 })
      .expect(201)
  ).body.id;
  const create = async (displayName: string) =>
    (
      await ctx
        .http()
        .post(base + '/staff')
        .set(owner.auth)
        .send({ displayName, serviceIds: [serviceId] })
        .expect(201)
    ).body.id;
  anna = await create('Anna');
  ola = await create('Ola');
  await ctx.prisma.staffMember.update({ where: { id: anna }, data: { userId: staff.userId } });
});

async function visit(
  staffId: string,
  hour: number,
  status: 'completed' | 'confirmed' | 'no_show' = 'completed',
) {
  const startAt = new Date(zonedToInstant(date, hour * 60, tz));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      status,
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 12000,
      autoCompletedAt: status === 'completed' ? endAt : null,
    },
  });
}
async function mode(controlledAccounting: boolean, user = owner, status = 200) {
  const location = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  return ctx
    .http()
    .patch(base)
    .set(user.auth)
    .send({ version: location.version, controlledAccounting })
    .expect(status);
}
async function read(user = owner) {
  const result = await ctx
    .http()
    .get(base + '/reports/settlement')
    .query({ date })
    .set(user.auth)
    .expect(200);
  return settlementSchema.parse(result.body);
}
function finish(row: DaySettlement['staff'][number], user = owner) {
  return ctx
    .http()
    .put(base + '/reports/settlement')
    .set(user.auth)
    .send({ staffId: row.id, date, snapshot: row.snapshot });
}
const fiscal = { totalGrosze: 34000, servicesGrosze: 34000, productsGrosze: 0 };
function close(user = owner, report: object | undefined = fiscal) {
  return ctx
    .http()
    .put(base + '/reports/till-close')
    .set(user.auth)
    .send({ date, countedCashGrosze: 10000, fiscal: report });
}

describe('CO2', () => {
  it('uses the booked price without manufacturing payments or counting cancelled attendance', async () => {
    await visit(anna, 0);
    await visit(ola, 12, 'no_show');
    await visit(ola, 13, 'confirmed');
    expect(await read()).toMatchObject({
      controlled: false,
      staff: [{ id: anna, clients: 1, totalGrosze: 12000, visits: [] }],
    });
    expect(await ctx.prisma.appointment.count({ where: { paidAt: { not: null } } })).toBe(0);
    await ctx
      .http()
      .get(base + '/reports/settlement')
      .query({ date })
      .set(staff.auth)
      .expect(403);
    await mode(true, staff, 403);
    await mode(true, manager);
    const controlled = await read();
    expect(controlled.staff[1]).toMatchObject({
      id: ola,
      missing: 1,
      visits: [{ completed: false }],
    });
    await finish(controlled.staff[1]!).expect(409);
    await mode(false);
    expect((await read()).staff).toHaveLength(1);
  });
  it('separates mixed payments, cosmetics and fully prepaid visits, even with broad calendar permissions', async () => {
    await mode(true);
    await ctx.prisma.membership.updateMany({
      where: { userId: staff.userId },
      data: {
        staffAccess: 'specialist_pro',
        permissionOverrides: { viewAllAppointments: true, viewReports: true, manageSettings: true },
      },
    });
    const mixed = await visit(anna, 9);
    const prepaid = await visit(anna, 10);
    await visit(ola, 11);
    await ctx.prisma.appointment.update({
      where: { id: mixed.id },
      data: {
        paidAt: new Date(),
        paymentMethod: 'card',
        checkoutMethod: 'mixed',
        splitCashGrosze: 5000,
        discountGrosze: 1000,
        tipGrosze: 1000,
        tipMethod: 'card',
      },
    });
    await ctx.prisma.productSale.create({
      data: {
        locationId,
        appointmentId: mixed.id,
        name: 'Serum',
        quantity: 2,
        unitPriceGrosze: 1500,
      },
    });
    await ctx.prisma.appointment.update({
      where: { id: prepaid.id },
      data: { bonusServiceGrosze: 12000 },
    });
    const day = await read(staff);
    expect(day).toMatchObject({
      scope: 'own',
      servicesGrosze: 11000,
      productsGrosze: 3000,
      staff: [{ id: anna, cashGrosze: 5000, cardGrosze: 9000, tipsOutGrosze: 0, missing: 0 }],
    });
    expect(day.staff[0]!.visits[1]).toMatchObject({
      bonusGrosze: 12000,
      marked: true,
      dueGrosze: 0,
    });
    await finish(day.staff[0]!, staff).expect(200);
    await mode(false, staff, 403);
    await ctx
      .http()
      .get(base + '/reports/till-close')
      .query({ date })
      .set(staff.auth)
      .expect(403);
    expect((await read()).staff[0]!.settled).toBe(true);
    await visit(anna, 13);
    expect((await read()).staff[0]).toMatchObject({ settled: false, missing: 1 });
  });

  it('limits staff to their own day, reuses checkout, locks incomplete shifts and reconciles the drawer once', async () => {
    await mode(true);
    const card = await visit(anna, 9);
    const cash = await visit(anna, 10);
    const other = await visit(ola, 11);
    await ctx.prisma.appointment.update({
      where: { id: card.id },
      data: { bonusServiceGrosze: 2000 },
    });
    await ctx.prisma.appointment.update({
      where: { id: other.id },
      data: { paidAt: new Date(), paymentMethod: 'blik' },
    });
    const mine = await read(staff);
    expect(mine.scope).toBe('own');
    expect(mine.staff.map((s) => s.id)).toEqual([anna]);
    expect(mine.staff[0]!.visits[0]).toMatchObject({ bonusGrosze: 2000, dueGrosze: 10000 });
    await finish(mine.staff[0]!, staff).expect(409);
    await finish((await read()).staff[1]!, staff).expect(404);
    await close(staff).expect(403);
    await close().expect(409);
    for (const a of [cash, card]) {
      const checkout =
        a === cash
          ? { method: 'cash', tipGrosze: 0, totalGrosze: 12000 }
          : { method: 'card', tipGrosze: 1000, totalGrosze: 11000, payTipNow: true };
      await ctx
        .http()
        .post(base + '/appointments/' + a.id + '/payment')
        .set(staff.auth)
        .send({ version: a.version, paid: true, checkout })
        .expect(200);
    }
    const shift = (await read(staff)).staff[0]!;
    expect(shift).toMatchObject({
      missing: 0,
      cashGrosze: 12000,
      cardGrosze: 10000,
      tipsOutGrosze: 1000,
    });
    await finish(mine.staff[0]!, staff).expect(409);
    await finish(shift, staff).expect(200);
    await close().expect(409);
    const team = await read(manager);
    expect(team.servicesGrosze).toBe(34000);
    expect(team.staff[0]!.settled).toBe(true);
    await finish(team.staff[1]!, manager).expect(200);
    await ctx
      .http()
      .put(base + '/reports/till-close')
      .set(owner.auth)
      .send({ date, countedCashGrosze: 0 })
      .expect(409);
    await close(manager, { ...fiscal, productsGrosze: 10 }).expect(400);
    const [closed] = await Promise.all([close(manager).expect(200), close(manager).expect(200)]);
    expect(await ctx.prisma.tillClose.count({ where: { locationId } })).toBe(1);
    expect(closed.body.close).toMatchObject({
      expectedCashGrosze: 11000,
      differenceGrosze: -1000,
      fiscal,
    });
    expect(closed.body.movements).toHaveLength(1);
    await mode(false);
    await mode(true);
    expect((await read()).staff.every((s) => s.settled)).toBe(true);
    expect(
      (
        await ctx
          .http()
          .get(base + '/reports/till-close')
          .query({ date })
          .set(manager.auth)
      ).body.close.fiscal,
    ).toEqual(fiscal);
    await ctx.prisma.appointment.update({
      where: { id: other.id },
      data: { paidAt: null, paymentMethod: null, version: { increment: 1 } },
    });
    expect((await read()).staff[1]!.settled).toBe(false);
    await close().expect(409);
  });
});
