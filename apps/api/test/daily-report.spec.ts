import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays } from '../src/scheduling/time';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { STAFF_DAILY_REPORT } from '../src/staff-alerts/daily-report-mail';
import {
  at,
  bookInSalon,
  dayAhead,
  deliverPush,
  drainNow,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let day: string;
let url: string;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  day = dayAhead(4);
  url = salon.base + '/daily-report';
});

const run = (h: number, m = 0, date = day) =>
  ctx.app.get(StaffAlertsJobs).run(new Date(at(date, h, m)));
const report = (user: SignedInUser, date = day) =>
  ctx.http().get(url).query({ date }).set(user.auth);
const save = (user: SignedInUser, fields: object, membershipId?: string) =>
  ctx
    .http()
    .put(url + '/settings')
    .query(membershipId ? { membershipId } : {})
    .set(user.auth)
    .send({ version: 0, ...fields });
const membership = (user: SignedInUser) =>
  ctx.prisma.membership.findFirstOrThrow({
    where: { userId: user.userId, organizationId: salon.orgId },
  });
const rows = (user: SignedInUser, type = 'summary.daily') =>
  ctx.prisma.notification.findMany({ where: { type, userId: user.userId } });
const emails = (user: SignedInUser) =>
  ctx.mail.allTo(user.email).filter((m) => m.subject.includes('Raport dnia'));
async function subscribe(user: SignedInUser) {
  await ctx
    .http()
    .post('/v1/me/push-subscriptions')
    .set(user.auth)
    .send({
      endpoint: 'https://fcm.googleapis.com/fcm/send/daily',
      keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' },
    })
    .expect(204);
}

describe('daily report settings and access', () => {
  it('starts off, validates the choices and serializes simultaneous saves', async () => {
    const initial = await ctx
      .http()
      .get(url + '/settings')
      .set(salon.owner.auth)
      .expect(200);
    expect(initial.body).toMatchObject({
      granted: true,
      version: 0,
      enabled: false,
      email: false,
      sendTime: null,
    });
    expect(registeredResponseSchema('DailyReportSettings').parse(initial.body)).toEqual(
      initial.body,
    );
    for (const bad of [
      { sendTime: '24:00' },
      { sections: [] },
      { sections: ['money', 'money'] },
      { sections: ['other'] },
    ])
      await save(salon.owner, bad).expect(400);
    for (const version of [0, 1]) {
      const both = await Promise.all(
        ['19:00', '20:00'].map((sendTime) =>
          save(salon.owner, { version, sendTime, enabled: true }),
        ),
      );
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    }
  });

  it('requires an explicit owner grant even for managers, and a manager cannot delegate or self-grant', async () => {
    const manager = await membership(salon.manager);
    await report(salon.manager).expect(403);
    await save(salon.manager, { granted: true, enabled: true }).expect(403);
    await save(salon.owner, { granted: true }, manager.id).expect(200);
    await save(salon.manager, { version: 1, enabled: true, sections: ['till'] }).expect(200);
    await save(salon.manager, { version: 2, granted: true }).expect(403);
    await save(salon.manager, { enabled: true }, (await membership(salon.owner)).id).expect(403);
    expect((await report(salon.manager).expect(200)).body).toEqual({
      date: day,
      currency: 'PLN',
      till: { closed: false },
    });
    await run(20, 30);
    expect(await rows(salon.manager)).toHaveLength(1);
    expect(await rows(salon.owner)).toHaveLength(0);
  });

  it('checks reception, specialist rights, inactive staff and removal before reading and delivering', async () => {
    const { id } = await membership(salon.kasia);
    const locationId = salon.locationId;
    await ctx.prisma.membershipLocation.create({ data: { membershipId: id, locationId } });
    for (const staffAccess of ['specialist', 'reception', 'specialist_pro'] as const) {
      await ctx.prisma.membership.update({ where: { id }, data: { staffAccess } });
      await save(salon.owner, { granted: true }, id).expect(403);
      await report(salon.kasia).expect(403);
    }
    await ctx.prisma.membership.update({
      where: { id },
      data: { permissionOverrides: { viewReports: true } },
    });
    await report(salon.kasia).expect(403);
    await save(salon.owner, { granted: true, enabled: true, email: true }, id).expect(200);
    const past = dayAhead(-1);
    const visit = await bookInSalon(ctx, salon, at(day, 14));
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: {
        staffId: salon.otherStaffId,
        startAt: new Date(at(past, 14)),
        endAt: new Date(at(past, 14, 30)),
        blockedUntil: new Date(at(past, 14, 30)),
      },
    });
    expect((await report(salon.kasia, past).expect(200)).body.unclosed).toEqual({
      total: 1,
      visits: [],
    });
    await ctx.prisma.notification.updateMany({ data: { pushedAt: new Date() } });
    await subscribe(salon.kasia);
    await run(20, 30);
    expect(await rows(salon.kasia)).toHaveLength(1);
    await ctx.prisma.membership.update({ where: { id }, data: { permissionOverrides: {} } });
    await report(salon.kasia).expect(403);
    await drainNow(ctx);
    await deliverPush(ctx);
    expect(emails(salon.kasia)).toHaveLength(0);
    expect(ctx.push.sent).toHaveLength(0);
    await ctx.prisma.membership.update({
      where: { id },
      data: { permissionOverrides: { viewReports: true } },
    });
    await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { active: false } });
    await report(salon.kasia).expect(403);
    await ctx.prisma.membership.delete({ where: { id } });
    await report(salon.kasia).expect(404);
    expect(await ctx.prisma.dailyReportSettings.count()).toBe(0);
  });

  it('cannot cross locations or organizations', async () => {
    const { id } = await membership(salon.manager);
    const second = await ctx.prisma.location.create({
      data: {
        organizationId: salon.orgId,
        name: 'North',
        slug: 'north',
        city: 'Test',
        country: 'PL',
        postalCode: '00-001',
        addressLine: 'Example',
      },
    });
    const other = await createOrgWithLocation(ctx, salon.manager, 'Other');
    await save(salon.owner, { granted: true, enabled: true }, id).expect(200);
    await save(
      salon.owner,
      { granted: true },
      (await ctx.prisma.membership.findFirstOrThrow({ where: { organizationId: other.orgId } })).id,
    ).expect(404);
    url = url.replace(salon.locationId, second.id);
    await report(salon.manager).expect(404);
    await save(salon.owner, { granted: true }, id).expect(404);
    url = url.replace(second.id, other.locationId);
    await report(salon.owner).expect(404);
    url = url.replace(salon.orgId, other.orgId);
    await report(salon.owner).expect(404);
  });
});

describe('evening delivery', () => {
  it('replaces only the subscriber’s 22:00 reminder, once across workers, and sends no amounts or names to the lock screen', async () => {
    const visit = await bookInSalon(ctx, salon, at(day, 14));
    await subscribe(salon.owner);
    await save(salon.owner, { enabled: true, email: true, sections: ['unclosed'] }).expect(200);
    await run(20, 29);
    expect(await rows(salon.owner)).toHaveLength(0);
    await Promise.all([run(20, 30), run(20, 30)]);
    await run(22);
    const alerts = await rows(salon.owner);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.data).toEqual({ locationId: salon.locationId, date: day, time: '20:30' });
    expect(await rows(salon.owner, 'visits.unclosed')).toHaveLength(0);
    expect(await rows(salon.manager, 'visits.unclosed')).toHaveLength(1);
    expect(await ctx.prisma.notificationOutbox.count({ where: { type: STAFF_DAILY_REPORT } })).toBe(
      1,
    );
    await drainNow(ctx);
    expect(emails(salon.owner)).toHaveLength(1);
    expect(emails(salon.owner)[0]!.text).toContain('Niezamknięte wizyty: 1');
    expect(emails(salon.owner)[0]!.text).not.toMatch(/PLN|zł|Przychód|Jan|Kasia/);
    await deliverPush(ctx);
    const pushes = ctx.push.sent.filter((p) => p.title === 'Raport dnia jest gotowy');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.body).toBe(day);
    expect(JSON.stringify(alerts)).not.toContain(visit.id);
  });

  it('uses special hours and a day off and associates a midnight close with the previous date', async () => {
    await save(salon.owner, { enabled: true }).expect(200);
    await ctx.prisma.workingHoursOverride.create({
      data: { staffId: salon.staffId, date: new Date(day), startMinute: 600, endMinute: 990 },
    });
    await ctx.prisma.timeOff.create({
      data: {
        staffId: salon.otherStaffId,
        startsAt: new Date(at(day, 7)),
        endsAt: new Date(at(day, 21)),
      },
    });
    await run(16, 59);
    expect(await rows(salon.owner)).toHaveLength(0);
    await run(17);
    expect(await rows(salon.owner)).toHaveLength(1);
    const next = addDays(day, 1);
    await ctx.prisma.workingHoursOverride.create({
      data: { staffId: salon.staffId, date: new Date(next), startMinute: 600, endMinute: 1440 },
    });
    await run(23, 59, next);
    await run(0, 29, addDays(day, 2));
    expect(await rows(salon.owner)).toHaveLength(1);
    await run(0, 30, addDays(day, 2));
    expect((await rows(salon.owner)).map((r) => r.data)).toContainEqual({
      date: next,
      time: '00:30',
      locationId: salon.locationId,
    });
    expect(await ctx.prisma.notificationOutbox.count({ where: { type: STAFF_DAILY_REPORT } })).toBe(
      0,
    );
  });

  it('uses salon wall time even across both DST changes', async () => {
    await save(salon.owner, { enabled: true, sendTime: '02:30' }).expect(200);
    await run(3, 29, '2027-03-28');
    expect(await rows(salon.owner)).toHaveLength(0);
    await run(3, 30, '2027-03-28');
    await run(2, 30, '2027-10-31');
    await ctx.app.get(StaffAlertsJobs).run(new Date('2027-10-31T01:30:00Z'));
    expect(await rows(salon.owner)).toHaveLength(2);
  });

  it('revocation cancels delivery and restores the ordinary reminder', async () => {
    const { id } = await membership(salon.manager);
    await save(
      salon.owner,
      { enabled: true, granted: true, email: true, sendTime: '18:10' },
      id,
    ).expect(200);
    await subscribe(salon.manager);
    await run(18, 10);
    await save(salon.owner, { version: 1, granted: false }, id).expect(200);
    await report(salon.manager).expect(403);
    await deliverPush(ctx);
    await drainNow(ctx);
    expect(ctx.push.sent).toHaveLength(0);
    expect(emails(salon.manager)).toHaveLength(0);
    await bookInSalon(ctx, salon, at(day, 13));
    await run(22);
    expect(await rows(salon.manager, 'visits.unclosed')).toHaveLength(1);
  });
});

it('matches paid services after discounts, units, visit outcomes, unpaid visits, till and tomorrow in salon time', async () => {
  const past = dayAhead(-2);
  const visit = async (
    hour: number,
    status: 'completed' | 'no_show' | 'cancelled' | 'confirmed',
    paid = false,
  ) => {
    const { id } = await bookInSalon(ctx, salon, at(day, hour));
    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        startAt: new Date(at(past, hour)),
        endAt: new Date(at(past, hour, 30)),
        blockedUntil: new Date(at(past, hour, 30)),
        status,
        ...(paid
          ? { paidAt: new Date(at(past, hour)), discountGrosze: 123, paymentMethod: 'cash' }
          : {}),
      },
    });
    return id;
  };
  const id = await visit(9, 'completed', true);
  const unpaid = await visit(10, 'completed');
  await visit(11, 'no_show');
  await visit(12, 'cancelled');
  await visit(13, 'confirmed');
  const locationId = salon.locationId;
  await ctx.prisma.productSale.create({
    data: { locationId, appointmentId: id, name: 'Test wax', quantity: 2, unitPriceGrosze: 1299 },
  });
  const tomorrow = addDays(past, 1);
  const next = await bookInSalon(ctx, salon, at(day, 15));
  await ctx.prisma.appointment.update({
    where: { id: next.id },
    data: {
      startAt: new Date(at(tomorrow, 0, 10)),
      endAt: new Date(at(tomorrow, 0, 40)),
      blockedUntil: new Date(at(tomorrow, 0, 40)),
    },
  });
  await ctx.prisma.tillClose.create({
    data: {
      locationId,
      date: new Date(past),
      countedCashGrosze: 0,
      expectedCashGrosze: 0,
      closedByName: 'Test',
      closedAt: new Date(),
    },
  });
  const { body } = await report(salon.owner, past).expect(200);
  expect(registeredResponseSchema('DailyReport').parse(body)).toEqual(body);
  expect(body).toMatchObject({
    date: past,
    currency: 'PLN',
    money: { revenueGrosze: 7877, planGrosze: null, occupancyPercent: 8 },
    visits: { total: 4, completed: 2, noShow: 1, cancelled: 1 },
    products: { quantity: 2, totalGrosze: 2598 },
    unclosed: {
      total: 2,
      visits: [{ appointmentId: unpaid, time: '10:00', staffName: 'Kasia' }, { time: '13:00' }],
    },
    till: { closed: true },
    tomorrow: { date: tomorrow, visits: 1, occupancyPercent: 0 },
  });
  expect(JSON.stringify(body)).not.toMatch(/Jan|Nowak|@example/);
});
