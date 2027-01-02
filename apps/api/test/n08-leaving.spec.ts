import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Response } from 'supertest';
import { sampleImage } from './profile-image';
import { lockStaff, timesFor } from '../src/booking/appointment-writer';
import { leavingSummarySchema } from '../src/booking/staff-leaving.service';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let s: Salon;
let path: string;
const start = (hour: number) => at(dayAhead(3), hour);
const summary = (who = s.owner) => ctx.http().get(path).set(who.auth);
const finish = (body: object = { version: 1 }, who = s.owner) =>
  ctx.http().post(path).set(who.auth).send(body);
const transfer = (id: string, extra: object = {}, who = s.manager) =>
  ctx
    .http()
    .post(path + '/appointments/' + id + '/transfer')
    .set(who.auth)
    .send({ version: 1, toStaffId: s.otherStaffId, ...extra });
const profile = () => ctx.prisma.staffMember.findUniqueOrThrow({ where: { id: s.staffId } });
const page = () =>
  ctx
    .http()
    .get('/v1/public/locations/' + s.slug)
    .expect(200);
const photo = (
  fields: object = { artistId: s.staffId, exampleServiceId: s.serviceId, caption: 'Fale' },
) =>
  ctx.prisma.photo.create({
    data: {
      locationId: s.locationId,
      contentType: 'image/png',
      data: new Uint8Array([1]),
      sizeBytes: 1,
      ...fields,
    },
  });
const userKey = () => ({
  userId_organizationId: { userId: s.kasia.userId, organizationId: s.orgId },
});

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  s = await setUpSalon(ctx);
  path = s.base + '/staff/' + s.staffId + '/leaving';
  await ctx.prisma.membership.update({
    where: userKey(),
    data: { locations: { create: { locationId: s.locationId } } },
  });
});

it('counts only future confirmed visits and rolls back every part of a refused departure', async () => {
  const b = await bookInSalon(ctx, s, start(12));
  const a = await bookInSalon(ctx, s, start(10));
  const cancelled = await bookInSalon(ctx, s, start(14));
  await ctx.prisma.appointment.update({
    where: { id: cancelled.id },
    data: { status: 'cancelled' },
  });
  const past = await bookInSalon(ctx, s, start(16));
  await ctx.prisma.appointment.update({
    where: { id: past.id },
    data: timesFor(+new Date(at(dayAhead(-1), 9)), { durationMinutes: 30, bufferMinutes: 0 }),
  });
  const work = await photo();
  const res = await summary().expect(200);
  expect(leavingSummarySchema.parse(res.body)).toMatchObject({
    version: 1,
    futureVisitCount: 2,
    futureVisits: [a, b],
    workCount: 1,
    works: [{ id: work.id, caption: 'Fale', serviceName: 'Strzyżenie' }],
  });
  expect(res.text).not.toContain('jan@example.com');
  const error = await finish({ version: 1, portfolio: 'delete' }).expect(409);
  expectError(error.body, 'STAFF_HAS_UPCOMING_VISITS');
  expect(error.body.futureVisitCount).toBe(2);
  expect(await profile()).toMatchObject({ active: true, userId: s.kasia.userId, version: 1 });
  expect(await ctx.prisma.photo.count()).toBe(1);
  await ctx.http().get(s.base).set(s.kasia.auth).expect(200);
});

it('uses normal availability, service, version and history checks and never copies a customer', async () => {
  const a = await bookInSalon(ctx, s, start(10));
  const b = await bookInSalon(ctx, { ...s, staffId: s.otherStaffId }, start(10));
  const visit = () => ctx.prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
  const before = await visit();
  await transfer(b.id).expect(404);
  await transfer(a.id, { toStaffId: s.staffId }).expect(409);
  await transfer(a.id, { version: 2 }).expect(409);
  await transfer(a.id, { allowOutsideHours: true }).expect(400);
  expectError((await transfer(a.id).expect(409)).body, 'SLOT_TAKEN');
  expectError(
    (await transfer(a.id, { start: start(7) }).expect(409)).body,
    'OUTSIDE_WORKING_HOURS',
  );
  const other = await ctx.prisma.staffMember.create({
    data: { locationId: s.locationId, displayName: 'Jan' },
  });
  expectError(
    (await transfer(a.id, { toStaffId: other.id }).expect(400)).body,
    'STAFF_SERVICE_MISMATCH',
  );
  expect(await visit()).toEqual(before);
  const move = () => transfer(a.id, { start: start(11) }).set('Idempotency-Key', 'transfer-n08');
  await move().expect(204);
  await move().expect(204);
  expect((await summary().expect(200)).body.futureVisitCount).toBe(0);
  await finish().expect(204);
  expect(await visit()).toMatchObject({
    staffId: s.otherStaffId,
    customerId: before.customerId,
    priceGrosze: 8000,
    version: 2,
    startAt: new Date(start(11)),
  });
  expect(await ctx.prisma.customer.count()).toBe(1);
  expect(
    await ctx.prisma.appointmentEvent.count({
      where: { appointmentId: a.id, type: 'rescheduled' },
    }),
  ).toBe(1);
});

it('keeps works by default, closes access on an existing session, preserves another organization and permits later removal', async () => {
  const work = await photo();
  const other = await createOrgWithLocation(ctx, s.kasia, 'Lato');
  await ctx.http().get(s.base).set(s.kasia.auth).expect(200);
  const leave = () => finish({ version: 1 }, s.manager).set('Idempotency-Key', 'departure-n08');
  await leave().expect(204);
  await leave().expect(204);
  await finish({ version: 1, portfolio: 'delete' }).expect(409);
  expect(await profile()).toMatchObject({ active: false, userId: null, version: 2 });
  await ctx.http().get(s.base).set(s.kasia.auth).expect(404);
  await ctx
    .http()
    .get('/v1/organizations/' + other.orgId + '/locations/' + other.locationId)
    .set(s.kasia.auth)
    .expect(200);
  const publicSalon = (await page()).body;
  expect(publicSalon.staff.map((p: { id: string }) => p.id)).toEqual([s.otherStaffId]);
  expect(publicSalon.photos).toContainEqual({ id: work.id, url: '/v1/public/photos/' + work.id });
  await ctx
    .http()
    .post(s.base + '/photos/portfolio/' + s.staffId)
    .set(s.owner.auth)
    .query({ caption: 'Fale', serviceId: s.serviceId })
    .type('image/png')
    .send(await sampleImage('png'))
    .expect(403);
  await ctx
    .http()
    .delete(s.base + '/photos/portfolio/' + s.staffId + '/' + work.id)
    .set(s.owner.auth)
    .expect(204);
  expect((await page()).body.photos).toEqual([]);
  expect(await ctx.prisma.auditLog.count({ where: { action: 'staff.left' } })).toBe(1);
});

it('only explicitly deletes this portfolio, keeping portraits, gallery and other works even after a pause', async () => {
  const work = await photo();
  const keep = [
    await photo({ staffId: s.staffId }),
    await photo({}),
    await photo({ artistId: s.otherStaffId }),
  ];
  await ctx
    .http()
    .patch(s.base + '/staff/' + s.staffId)
    .set(s.owner.auth)
    .send({ version: 1, active: false })
    .expect(200);
  expect((await summary().expect(200)).body.workCount).toBe(1);
  expect((await page()).body.photos).toHaveLength(1);
  await finish({ version: 1, portfolio: 'delete' }).expect(409);
  await finish({ version: 2, portfolio: 'delete' }, s.manager).expect(204);
  await ctx
    .http()
    .get('/v1/public/photos/' + work.id)
    .expect(404);
  expect(await ctx.prisma.photo.count({ where: { id: { in: keep.map((p) => p.id) } } })).toBe(3);
});

it('shows only live outgoing invitations to the owner, and revokes incoming links', async () => {
  const other = await createOrgWithLocation(ctx, s.owner, 'Zima');
  const invite = (tag: string, fields: object = {}) =>
    ctx.prisma.invitation.create({
      data: {
        organizationId: s.orgId,
        role: 'staff',
        locationIds: [s.locationId],
        email: tag + '@example.com',
        tokenHash: tag,
        invitedByUserId: s.kasia.userId,
        expiresAt: new Date(Date.now() + 60_000),
        ...fields,
      },
    });
  const sent = await invite('open');
  await invite('accepted', { acceptedAt: new Date() });
  await invite('expired', { expiresAt: new Date(0) });
  await invite('revoked', { revokedAt: new Date() });
  await invite('other', { organizationId: other.orgId, locationIds: [other.locationId] });
  const incoming = await invite('in', { invitedByUserId: s.owner.userId, email: s.kasia.email });
  const pending = (await summary().expect(200)).body.pendingInvitations;
  expect(pending).toEqual([
    { id: sent.id, email: sent.email, role: 'staff', expiresAt: sent.expiresAt.toISOString() },
  ]);
  expect((await summary(s.manager).expect(200)).body).not.toHaveProperty('pendingInvitations');
  await finish().expect(204);
  const find = (id: string) => ctx.prisma.invitation.findUniqueOrThrow({ where: { id } });
  expect((await find(incoming.id)).revokedAt).not.toBeNull();
  expect((await find(sent.id)).revokedAt).toBeNull();
});

it('works without an account or works and closes a pending invitation to that profile', async () => {
  path = s.base + '/staff/' + s.otherStaffId + '/leaving';
  const invite = () =>
    ctx
      .http()
      .post('/v1/organizations/' + s.orgId + '/invitations')
      .set(s.owner.auth)
      .send({
        email: 'nowa@example.com',
        role: 'staff',
        locationIds: [s.locationId],
        staffMemberId: s.otherStaffId,
      });
  const id = (await invite().expect(201)).body.id;
  expect((await summary().expect(200)).body).toMatchObject({
    workCount: 0,
    works: [],
    pendingInvitations: [],
  });
  await finish().expect(204);
  expect(
    (await ctx.prisma.invitation.findUniqueOrThrow({ where: { id } })).revokedAt,
  ).not.toBeNull();
  await invite().expect(404);
  expect(await profile()).toMatchObject({ active: true, userId: s.kasia.userId });
});

it('denies reception and specialists even with team permissions, outsiders and removed members', async () => {
  const { id } = await bookInSalon(ctx, s, start(12));
  async function denied(who: typeof s.owner, status: number) {
    await summary(who).expect(status);
    await transfer(id, {}, who).expect(status);
    await finish({ version: 1 }, who).expect(status);
  }
  await denied(s.kasia, 403);
  for (const staffAccess of ['specialist_pro', 'reception'] as const) {
    await ctx.prisma.membership.update({
      where: userKey(),
      data: { staffAccess, permissionOverrides: { manageTeam: true, manageAllAppointments: true } },
    });
    await denied(s.kasia, 403);
  }
  const guest = await signUp(ctx, 'obcy@example.com');
  await createOrgWithLocation(ctx, guest, 'Inny');
  await denied(guest, 404);
  await ctx.prisma.membership.deleteMany({ where: { userId: s.manager.userId } });
  await denied(s.manager, 404);
  expect(await profile()).toMatchObject({ active: true, userId: s.kasia.userId });
});

it('protects the owner and does not let a manager remove another manager', async () => {
  await ctx.prisma.staffMember.update({
    where: { id: s.staffId },
    data: { userId: s.owner.userId },
  });
  await finish().expect(403);
  await finish({ version: 1 }, s.manager).expect(403);
  await ctx.prisma.staffMember.update({
    where: { id: s.staffId },
    data: { userId: s.manager.userId },
  });
  await finish({ version: 1 }, s.manager).expect(403);
  await finish().expect(204);
  await ctx.http().get(s.base).set(s.manager.auth).expect(404);
});

it('ends only this branch assignment, even with multiple profiles in one organization', async () => {
  const other = await ctx
    .http()
    .post('/v1/organizations/' + s.orgId + '/locations')
    .set(s.owner.auth)
    .send({ ...LOCATION, name: 'Wola' })
    .expect(201);
  const locationId = other.body.id;
  const branch = '/v1/organizations/' + s.orgId + '/locations/' + locationId;
  await ctx.prisma.membership.update({
    where: userKey(),
    data: { locations: { create: { locationId } } },
  });
  const here = await ctx.prisma.staffMember.create({
    data: { locationId, userId: s.kasia.userId, displayName: 'Kasia' },
  });
  await ctx
    .http()
    .post(branch + '/staff/' + here.id + '/leaving')
    .set(s.manager.auth)
    .send({ version: 1 })
    .expect(404);
  await finish({ version: 1 }, s.manager).expect(204);
  await ctx.http().get(s.base).set(s.kasia.auth).expect(404);
  await ctx.http().get(branch).set(s.kasia.auth).expect(200);
  expect(await ctx.prisma.staffMember.findUnique({ where: { id: here.id } })).toMatchObject({
    active: true,
    userId: s.kasia.userId,
  });
});

it('serializes competing departures and releases unconfirmed holds', async () => {
  const held = await ctx
    .http()
    .post('/v1/public/locations/' + s.slug + '/holds')
    .send({ serviceId: s.serviceId, staffId: s.staffId, start: start(11) })
    .expect(201);
  const results = await Promise.all([finish(), finish()]);
  expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
  expect(await ctx.prisma.auditLog.count({ where: { action: 'staff.left' } })).toBe(1);
  expect(
    await ctx.prisma.appointment.findUnique({ where: { id: held.body.holdId } }),
  ).toMatchObject({ status: 'expired' });
});

it('refuses a concurrent booking that saw the specialist as available before departure', async () => {
  const requests: Promise<Response>[] = [];
  await ctx.prisma.$transaction(
    async (tx) => {
      // Let both requests pass their initial reads and queue behind the same calendar lock.
      await lockStaff(tx, s.staffId);
      const queued = () => ctx.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'`;
      requests.push(finish().then((r) => r));
      await expect.poll(queued, { timeout: 3000 }).toHaveLength(1);
      requests.push(
        ctx
          .http()
          .post(s.base + '/appointments')
          .set(s.owner.auth)
          .send({
            staffId: s.staffId,
            serviceId: s.serviceId,
            start: start(12),
            customer: { name: 'Ola', phone: '+48600100300' },
          })
          .then((r) => r),
      );
      await expect.poll(queued, { timeout: 3000 }).toHaveLength(2);
    },
    { timeout: 10000 },
  );
  const results = await Promise.all(requests);
  expect(results.map((r) => r.status)).toEqual([204, 409]);
  expectError(results[1]!.body, 'SLOT_TAKEN');
  expect(await ctx.prisma.appointment.count()).toBe(0);
  expect(await ctx.prisma.customer.count()).toBe(0);
});

it('keeps only one move when two visits compete for the same chair', async () => {
  const a = await bookInSalon(ctx, s, start(10));
  const b = await bookInSalon(ctx, s, start(12));
  const results = await Promise.all([transfer(a.id), transfer(b.id, { start: start(10) })]);
  expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
  expect((await finish().expect(409)).body.futureVisitCount).toBe(1);
  expect(await ctx.prisma.appointment.count({ where: { staffId: s.otherStaffId } })).toBe(1);
});
