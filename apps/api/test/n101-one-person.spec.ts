import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  type TestContext,
} from './helpers';

type Branch = Pick<Salon, 'base' | 'staffId' | 'locationId' | 'serviceId' | 'slug'>;
let ctx: TestContext;
let a: Salon;
let b: Branch;
const day = dayAhead(4);
const time = (hour: number, minute = 0) => at(day, hour, minute);
const path = (branch: Branch) => branch.base + '/staff/' + branch.staffId + '/calendar-link';
const link = (linked = true, from: Branch = a, otherStaffId = b.staffId, auth = a.owner.auth) =>
  ctx.http().put(path(from)).set(auth).send({ otherStaffId, linked });
const book = (branch: Branch, hour: number, minute = 0) =>
  ctx
    .http()
    .post(branch.base + '/appointments')
    .set(a.owner.auth)
    .send({
      staffId: branch.staffId,
      serviceId: branch.serviceId,
      start: time(hour, minute),
      allowOutsideHours: true,
      customer: { name: 'Mila', phone: '+48600000011' },
    });
const hold = (branch: Branch, hour: number) =>
  ctx
    .http()
    .post('/v1/public/locations/' + branch.slug + '/holds')
    .send({ staffId: branch.staffId, serviceId: branch.serviceId, start: time(hour) });
const block = (branch: Branch, hour: number, staffId: string | null = branch.staffId) =>
  ctx
    .http()
    .post(branch.base + '/time-blocks')
    .set(a.owner.auth)
    .send({ staffId, start: time(hour), end: time(hour + 1), allowAppointments: true });
const vacation = (branch: Branch, hour: number) =>
  ctx
    .http()
    .post(branch.base + '/staff/' + branch.staffId + '/time-off')
    .set(a.owner.auth)
    .send({ start: day + 'T' + hour + ':00', end: day + 'T' + (hour + 1) + ':00' });
async function slots(branch: Branch) {
  const { body } = await ctx
    .http()
    .get('/v1/public/locations/' + branch.slug + '/availability')
    .query({ serviceId: branch.serviceId, staffId: branch.staffId, from: day, to: day })
    .expect(200);
  expect(
    body.slots.every((s: { staffIds: string[] }) => s.staffIds.join() === branch.staffId),
  ).toBe(true);
  return body.slots.map((s: { time: string }) => s.time);
}

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  a = await setUpSalon(ctx);
  const auth = a.owner.auth;
  const { body: loc } = await ctx
    .http()
    .post('/v1/organizations/' + a.orgId + '/locations')
    .set(auth)
    .send(LOCATION)
    .expect(201);
  const base = '/v1/organizations/' + a.orgId + '/locations/' + loc.id;
  await ctx
    .http()
    .patch(base)
    .set(auth)
    .send({ version: loc.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  const { body: service } = await ctx
    .http()
    .post(base + '/services')
    .set(auth)
    .send({ name: 'Kolor', durationMinutes: 30, bufferMinutes: 15, priceGrosze: 7000 })
    .expect(201);
  const { body: staff } = await ctx
    .http()
    .post(base + '/staff')
    .set(auth)
    .send({ displayName: 'Kat', serviceIds: [service.id] })
    .expect(201);
  await ctx
    .http()
    .put(base + '/staff/' + staff.id + '/working-hours')
    .set(auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '08:00', end: '20:00' }],
      })),
    })
    .expect(200);
  b = { base, staffId: staff.id, serviceId: service.id, locationId: loc.id, slug: loc.slug };
});

it('limits both ends to the same organization and to locations managed by the caller', async () => {
  const auth = a.manager.auth;
  expect((await ctx.http().get(path(a)).set(auth).expect(200)).body.choices).toEqual([]);
  await link(true, a, b.staffId, auth).expect(404);
  await link(true, b, a.staffId, auth).expect(404);
  await link(true, a, a.otherStaffId).expect(404);
  const other = await createOrgWithLocation(ctx, a.owner, 'Studio');
  const foreign = await ctx.prisma.staffMember.create({
    data: { displayName: 'Kat', locationId: other.locationId },
  });
  await link(true, a, foreign.id).expect(404);
  await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: a.manager.userId, organizationId: a.orgId } },
    data: { locations: { create: { locationId: b.locationId } } },
  });
  expect((await ctx.http().get(path(a)).set(auth).expect(200)).body.choices).toEqual([
    { id: b.staffId, displayName: 'Kat', locationName: LOCATION.name },
  ]);
  await link(true, a, b.staffId, auth).expect(200);
  await ctx.prisma.membership.delete({
    where: { userId_organizationId: { userId: a.manager.userId, organizationId: a.orgId } },
  });
  await ctx.http().get(path(a)).set(auth).expect(404);
  await link(false, a, b.staffId, auth).expect(404);
});

it.each(['specialist', 'reception', 'specialist_pro'] as const)(
  'rejects %s even with both locations and team permissions',
  async (staffAccess) => {
    await ctx.prisma.membership.update({
      where: { userId_organizationId: { userId: a.kasia.userId, organizationId: a.orgId } },
      data: {
        staffAccess,
        permissionOverrides: { manageTeam: true },
        locations: { create: [{ locationId: a.locationId }, { locationId: b.locationId }] },
      },
    });
    await ctx.http().get(path(a)).set(a.kasia.auth).expect(403);
    await link(true, a, b.staffId, a.kasia.auth).expect(403);
  },
);

it('keeps old overlaps intact, reports only times, retries safely and unlinks symmetrically', async () => {
  await book(a, 10, 15).expect(201);
  await book(b, 10).expect(201);
  await block(b, 12).expect(201);
  await vacation(a, 12).expect(201);
  const before = await ctx.prisma.appointment.findMany({ orderBy: { id: 'asc' } });
  const result = await link().expect(200);
  expect(result.body.overlaps).toEqual([
    { start: day + ' 10:15', end: day + ' 10:45' },
    { start: day + ' 12:00', end: day + ' 13:00' },
  ]);
  expect((await link().expect(200)).body).toEqual(result.body);
  expect((await ctx.http().get(path(b)).set(a.owner.auth)).body.linked.id).toBe(a.staffId);
  expect(await ctx.prisma.appointment.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  const profile = await ctx
    .http()
    .get(b.base + '/staff/' + b.staffId)
    .set(a.owner.auth)
    .expect(200);
  expect(profile.body.userId).toBeNull();
  expect(profile.body).not.toHaveProperty('calendarPersonId');
  await link(true, b, a.otherStaffId).expect(409);
  await link(false, b, a.staffId).expect(200);
  await book(a, 15).expect(201);
  await book(b, 15).expect(201);
});

it('checks buffers, moves, holds, breaks and leave in both directions, including overrides', async () => {
  await link().expect(200);
  await book(b, 10).expect(201);
  await book(a, 10, 30).expect(409);
  await book(a, 10, 45).expect(201);
  await hold(a, 10).expect(409);
  await block(a, 10).expect(409);
  await block(a, 10, null).expect(409);
  await vacation(a, 10).expect(409);
  await vacation(a, 12).expect(201);
  await block(a, 13).expect(201);
  await block(a, 14, null).expect(201);
  const free = await slots(b);
  for (const hour of [12, 13, 14]) {
    expect(free).not.toContain(hour + ':00');
    await book(b, hour).expect(409);
    await hold(b, hour).expect(409);
  }
  expect(free).toContain('15:00');
  const visit = await book(b, 15).expect(201);
  await ctx
    .http()
    .post(b.base + '/appointments/' + visit.body.id + '/reschedule')
    .set(a.owner.auth)
    .send({ version: 1, start: time(13), allowOutsideHours: true })
    .expect(409);
  const reservation = await hold(b, 17).expect(201);
  expect(await slots(a)).not.toContain('17:00');
  await book(a, 17).expect(409);
  await ctx.prisma.appointment.update({
    where: { id: reservation.body.holdId },
    data: { holdExpiresAt: new Date(0) },
  });
  expect(await slots(a)).toContain('17:00');
  await book(a, 17).expect(201);
  await book({ ...a, staffId: a.otherStaffId }, 10).expect(201);
});

it('serializes competing writes in different branches and opposite link requests', async () => {
  await Promise.all([link().expect(200), link(true, b, a.staffId).expect(200)]);
  for (const race of [
    () => [book(a, 10), book(b, 10)],
    () => [hold(b, 11), hold(a, 11)],
    () => [book(a, 12), block(b, 12)],
    () => [vacation(a, 13), book(b, 13)],
    () => [book(a, 14), block(b, 14, null)],
  ]) {
    const results = await Promise.all(race());
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  }
});

it('skips busy weeks, checks block edits, and releases cancelled visits and deleted breaks', async () => {
  await link().expect(200);
  const visit = await book(a, 10).expect(201);
  const { body: series } = await ctx
    .http()
    .post(b.base + '/time-blocks/series')
    .set(a.owner.auth)
    .send({ staffId: b.staffId, start: time(10), end: time(11), weeks: 2, allowAppointments: true })
    .expect(201);
  expect(series.skippedDates).toEqual([day]);
  expect(series.items).toHaveLength(1);
  const { body: rest } = await block(b, 15).expect(201);
  const url = b.base + '/time-blocks/' + rest.id;
  await ctx
    .http()
    .patch(url)
    .set(a.owner.auth)
    .send({ version: 1, start: time(10), end: time(11), allowAppointments: true })
    .expect(409);
  expect(await slots(a)).not.toContain('15:00');
  await ctx.http().delete(url).set(a.owner.auth).expect(204);
  expect(await slots(a)).toContain('15:00');
  await ctx
    .http()
    .post(a.base + '/appointments/' + visit.body.id + '/cancel')
    .set(a.owner.auth)
    .send({ version: 1, reason: 'Zmiana terminu' })
    .expect(200);
  await hold(b, 10).expect(201);
});

it('does not expose the link or the other branch to a manager who lost that location', async () => {
  await link().expect(200);
  const auth = a.manager.auth;
  const { body } = await ctx.http().get(path(a)).set(auth).expect(200);
  expect(body).toMatchObject({ linked: null, choices: [], overlaps: [] });
  await link(false, a, b.staffId, auth).expect(404);
  await ctx.http().get(path(b)).set(auth).expect(404);
  await book(b, 16).expect(201);
  const calendar = await ctx
    .http()
    .get(a.base + '/calendar')
    .set(auth)
    .query({ from: day, to: day })
    .expect(200);
  expect(calendar.body.linkedBusy).toEqual([
    { staffId: a.staffId, start: time(16), end: time(16, 45) },
  ]);
  expect(calendar.body.appointments).toEqual([]);
  expect(calendar.text).not.toContain(b.staffId);
  await book(a, 16).expect(409);
});
