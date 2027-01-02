import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import {
  createTestApp,
  resetState,
  createOrgWithLocation,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { shiftReminder, changeReminder } from '../src/reports/shift-reminders';
import { effectivePermissions } from '../src/organizations/permissions';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { deliverPush } from './audit-notif-helpers';
import { pushMessage } from '../src/push/push-texts';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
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
  day = date,
) {
  const startAt = new Date(zonedToInstant(day, hour * 60, tz));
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
  it.each(['2026-03-29', '2026-10-25'])(
    'keeps the shift on the start day and takes cash after midnight on %s',
    async (day) => {
      await mode(true);
      const late = await visit(anna, 23.75, 'completed', day);
      await ctx.prisma.appointment.update({
        where: { id: late.id },
        data: { paidAt: late.endAt, paymentMethod: 'cash' },
      });
      const next = addDays(day, 1);
      const early = await visit(ola, 0, 'completed', next);
      await ctx.prisma.appointment.update({
        where: { id: early.id },
        data: { paidAt: early.endAt, paymentMethod: 'card' },
      });
      for (const [date, id, expectedCashGrosze] of [
        [day, late.id, 0],
        [next, early.id, 12000],
      ] as const) {
        const report = (name: string) =>
          ctx.http().get(`${base}/reports/${name}`).set(owner.auth).query({ date }).expect(200);
        expect((await report('settlement')).body).toMatchObject({
          servicesGrosze: 12000,
          staff: [{ visits: [{ id }] }],
        });
        expect((await report('till-close')).body.expectedCashGrosze).toBe(expectedCashGrosze);
      }
    },
  );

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
    const history = await ctx
      .http()
      .get(base + '/reports/till-history')
      .query({ date })
      .set(manager.auth)
      .expect(200);
    expect(history.body.closes).toMatchObject([
      { before: null, after: { fiscal } },
      { before: { fiscal }, after: { fiscal } },
    ]);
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

describe('a shift settled by an owner or a manager from the visits', () => {
  const pay = (v: { id: string; version: number }, method: string, user = owner) =>
    ctx
      .http()
      .post(base + '/appointments/' + v.id + '/payment')
      .set(user.auth)
      .send({ version: v.version, paid: true, method })
      .expect(200);
  const annaShift = async () => (await read()).staff.find((s) => s.id === anna)!;

  it('finishes with the last payment and stays finished after a correction', async () => {
    await mode(true);
    const first = await visit(anna, 0);
    const second = await visit(anna, 0.5);
    await visit(ola, 0);
    await pay(first, 'cash');
    expect(await annaShift()).toMatchObject({ missing: 1, settled: false });
    const paid = await pay(second, 'cash', manager);
    expect(await annaShift()).toMatchObject({ missing: 0, settled: true });
    expect((await read()).staff.find((s) => s.id === ola)).toMatchObject({ settled: false });
    expect(
      await ctx.prisma.shiftSettlement.findFirstOrThrow({ where: { staffId: anna } }),
    ).toMatchObject({ settledByUserId: manager.userId });
    const changed = await pay({ id: second.id, version: paid.body.version }, 'card');
    expect(await annaShift()).toMatchObject({ cardGrosze: 12000, settled: true });
    await ctx
      .http()
      .post(base + '/appointments/' + second.id + '/payment')
      .set(owner.auth)
      .send({ version: changed.body.version, paid: false })
      .expect(200);
    expect(await annaShift()).toMatchObject({ missing: 1, settled: false });
  });

  it('leaves the shift to the specialist who marks their own clients', async () => {
    await mode(true);
    const v = await visit(anna, 0);
    await pay(v, 'cash', staff);
    expect(await annaShift()).toMatchObject({ missing: 0, settled: false });
  });

  it('writes no shift where days are not settled', async () => {
    const v = await visit(anna, 0);
    await pay(v, 'cash');
    expect(await ctx.prisma.shiftSettlement.count()).toBe(0);
  });
});

describe('CO3', () => {
  const yesterday = addDays(date, -1);
  const at = (minute: number, day = date) => new Date(zonedToInstant(day, minute, tz));
  const calendar = (user = staff) =>
    ctx
      .http()
      .get(base + '/calendar')
      .query({ from: date, to: date })
      .set(user.auth)
      .expect(200);
  const unlock = (user: SignedInUser) =>
    ctx
      .http()
      .put(base + '/reports/settlement/reminder')
      .set(user.auth)
      .send({ action: 'unlock', staffId: anna, date: yesterday });

  it("closes colleagues' columns too while yesterday is not settled, and opens them afterwards", async () => {
    await mode(true);
    await visit(anna, 10, 'completed', yesterday);
    await visit(anna, 10, 'confirmed');
    await visit(ola, 11, 'confirmed');
    const names = (list: { displayName: string }[]) => list.map((s) => s.displayName);
    const closed = (await calendar()).body;
    expect(closed.reminder).toMatchObject({ locked: true });
    expect(closed.appointments).toEqual([]);
    expect(names(closed.staff)).toEqual(['Anna']);
    await unlock(owner).expect(204);
    const open = (await calendar()).body;
    expect(names(open.staff)).toEqual(['Anna', 'Ola']);
    expect(open.appointments).toHaveLength(2);
  });

  it('uses the last attended end, persists a single snooze and never postpones a different shift', async () => {
    await mode(true);
    await visit(anna, 10);
    await visit(anna, 18, 'confirmed');
    await visit(anna, 20, 'no_show');
    await visit(ola, 21);
    const location = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    const m = {
      membershipId: 'm',
      organizationId: location.organizationId,
      role: 'staff' as const,
      locationIds: [locationId],
      access: 'specialist' as const,
      permissions: effectivePermissions('staff', 'specialist', null, {}),
    };
    const show = (minute: number) =>
      shiftReminder(ctx.prisma, location, m, staff.userId, true, +at(minute));
    const later = (minute: number, staffId = anna) =>
      changeReminder(
        ctx.prisma,
        location,
        m,
        staff.userId,
        { date, staffId, action: 'snooze' },
        +at(minute),
      );
    const start = 19 * 60;
    expect(await show(start - 1)).toBeUndefined();
    await expect(later(start - 1)).rejects.toMatchObject({ status: 409 });
    expect(await show(start)).toEqual({
      date,
      staffId: anna,
      end: '18:30',
      visits: 2,
      missing: 2,
      locked: false,
      canSnooze: true,
    });
    await expect(later(start, ola)).rejects.toMatchObject({ status: 404 });
    const results = await Promise.allSettled([later(start), later(start)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await show(start + 29)).toBeUndefined();
    expect(await show(start + 30)).toMatchObject({ canSnooze: false });
    await expect(later(start + 30)).rejects.toMatchObject({ status: 409 });
    await visit(anna, 20.5, 'confirmed');
    expect(await show(start + 30)).toBeUndefined();
  });

  it('sends each slot once in local time, including management and the next morning, only in controlled mode', async () => {
    await visit(anna, 18);
    const jobs = ctx.app.get(StaffAlertsJobs);
    const feed = () =>
      ctx.prisma.notification.findMany({
        where: { type: 'settlement.reminder' },
        orderBy: { id: 'asc' },
      });
    await jobs.run(at(18 * 60 + 30));
    expect(await feed()).toEqual([]);
    await mode(true);
    for (const minute of [1109, 1110, 1111, 1140, 1170, 1200, 1230, 1260, 1261, 1290, 1320, 1350])
      await jobs.run(at(minute));
    for (const minute of [479, 480, 481, 510]) await jobs.run(at(minute, addDays(date, 1)));
    const rows = await feed();
    const mine = rows.filter((r) => r.userId === staff.userId);
    expect(mine.map((r) => (r.data as { time: string }).time)).toEqual([
      '18:30',
      '19:00',
      '19:30',
      '20:00',
      '20:30',
      '21:00',
      '21:30',
      '22:00',
      '08:00',
    ]);
    expect(mine.at(-1)?.data).toMatchObject({ date, shift: { kind: 'morning', missing: 1 } });
    for (const user of [owner, manager]) {
      const theirs = rows.filter((r) => r.userId === user.userId);
      expect(theirs).toHaveLength(1);
      expect(theirs[0]?.data).toMatchObject({
        time: '21:00',
        staffName: 'Anna',
        shift: { kind: 'manager' },
      });
      expect(pushMessage('pl', theirs[0]!).title).toBe('Anna nie rozliczył dnia');
    }
    for (const locale of [
      'pl',
      'en',
      'uk',
      'ru',
      'tr',
      'sq',
      'lt',
      'de',
      'fr',
      'es',
      'it',
      'pt',
    ] as const) {
      for (const row of rows) {
        const message = pushMessage(locale, row);
        expect(message.title + ' ' + message.body).not.toMatch(/\{|GESTALT|VIBNI|undefined/);
        expect(message.url).toBe(`/${locale}/app/calendar?date=${date}`);
      }
    }
  });

  it('delivers in the account language and drops queued pushes after switching to simple mode', async () => {
    await mode(true);
    await visit(anna, 18);
    await ctx.prisma.user.update({ where: { id: staff.userId }, data: { locale: 'uk' } });
    await ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(staff.auth)
      .send({
        endpoint: 'https://fcm.googleapis.com/fcm/send/staff',
        keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' },
      })
      .expect(204);
    const jobs = ctx.app.get(StaffAlertsJobs);
    await jobs.run(at(18 * 60 + 30));
    await deliverPush(ctx);
    expect(ctx.push.sent).toMatchObject([
      { title: 'Зміна закінчилася', url: `/uk/app/calendar?date=${date}` },
    ]);
    await jobs.run(at(19 * 60));
    await mode(false);
    await deliverPush(ctx);
    expect(ctx.push.sent).toHaveLength(1);
  });

  it('redacts the calendar, refuses direct booking, and only the owner can unlock without settling', async () => {
    await visit(anna, 14, 'completed', yesterday);
    const v = await visit(anna, 10, 'confirmed');
    const customer = await ctx.prisma.customer.create({
      data: {
        organizationId: (await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }))
          .organizationId,
        name: 'Tomasz',
        phone: '+48123456789',
      },
    });
    await ctx.prisma.appointment.update({ where: { id: v.id }, data: { customerId: customer.id } });
    await visit(ola, 11, 'confirmed');
    expect((await calendar()).body.reminder).toBeUndefined();
    await unlock(owner).expect(403);
    await mode(true);
    const locked = await calendar();
    expect(locked.body.appointments).toEqual([]);
    expect(locked.body.reminder).toEqual({
      staffId: anna,
      date: yesterday,
      today: date,
      locked: true,
      canSnooze: false,
      end: '14:30',
      visits: 1,
      missing: 1,
      schedule: [{ time: '10:00', customer: 'Tomasz' }],
    });
    // The window shows what yesterday's unmarked visits come to; today's stay hidden.
    const { settle, ...schedule } = locked.body;
    expect(settle).toEqual({
      staffId: anna,
      date: yesterday,
      required: true,
      missing: 1,
      missingGrosze: 12000,
    });
    expect(JSON.stringify(schedule)).not.toMatch(/Combo|(?<![\w-])12000(?![\w-])|48123456789/);
    expect((await calendar(manager)).body.appointments).toHaveLength(2);
    await ctx
      .http()
      .get(base + '/appointments/' + v.id)
      .set(staff.auth)
      .expect(403);
    await ctx
      .http()
      .get(base + '/appointments')
      .query({ from: date, to: date })
      .set(staff.auth)
      .expect(403);
    await ctx
      .http()
      .post(base + '/appointments')
      .set(staff.auth)
      .send({ staffId: anna, serviceId, customerId: customer.id, start: at(720).toISOString() })
      .expect(403);
    await ctx
      .http()
      .get(base + '/reports/settlement')
      .query({ date })
      .set(staff.auth)
      .expect(403);
    const day = async () =>
      settlementSchema.parse(
        (
          await ctx
            .http()
            .get(base + '/reports/settlement')
            .query({ date: yesterday })
            .set(owner.auth)
            .expect(200)
        ).body,
      );
    expect((await day()).staff[0]?.canUnlock).toBe(true);
    await unlock(staff).expect(403);
    await unlock(manager).expect(403);
    await unlock(owner).expect(204);
    const open = await calendar();
    expect(open.headers.etag).not.toBe(locked.headers.etag);
    expect(open.body.reminder?.locked).not.toBe(true);
    // The own visit and the colleague's: the whole calendar is open again.
    expect(open.body.appointments).toHaveLength(2);
    const after = (await day()).staff[0]!;
    expect(after.canUnlock).toBeUndefined();
    expect(after.settled).toBe(false);
    expect(await ctx.prisma.shiftSettlement.count()).toBe(0);
  });

  it('keeps yesterday locked even with no missing payments until CO2 confirms, then stops the reminders', async () => {
    await mode(true);
    const v = await visit(anna, 13, 'completed', yesterday);
    await ctx.prisma.appointment.update({
      where: { id: v.id },
      data: { paidAt: new Date(), paymentMethod: 'cash' },
    });
    expect((await calendar()).body.reminder).toMatchObject({ locked: true, missing: 0 });
    const path = base + '/reports/settlement';
    const day = await ctx.http().get(path).query({ date: yesterday }).set(staff.auth).expect(200);
    await ctx
      .http()
      .put(path)
      .set(staff.auth)
      .send({ date: yesterday, staffId: anna, snapshot: day.body.staff[0].snapshot })
      .expect(200);
    expect((await calendar()).body.reminder).toBeUndefined();
    await ctx.app.get(StaffAlertsJobs).run(at(480));
    expect(await ctx.prisma.notification.count({ where: { type: 'settlement.reminder' } })).toBe(0);
  });
});
