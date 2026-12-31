import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { timesFor } from '../src/booking/appointment-writer';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const customer = { name: 'Jan Nowak', phone: '+48600100200' };
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let day: string;
let a: Awaited<ReturnType<typeof branch>>;

const at = (hour: number, date = day) =>
  new Date(zonedToInstant(date, hour * 60, tz)).toISOString();

async function branch(user: SignedInUser, org: string, id: string) {
  const base = `/v1/organizations/${org}/locations/${id}`;
  const post = (path: string, data: object) =>
    ctx
      .http()
      .post(base + path)
      .set(user.auth)
      .send(data)
      .expect(201);
  const { body: service } = await post('/services', {
    name: 'Cut',
    durationMinutes: 30,
    priceGrosze: 5000,
  });
  const staff = async (displayName: string) =>
    (await post('/staff', { displayName, serviceIds: [service.id] })).body.id as string;
  const staffId = await staff('Ola');
  const appointments = base + '/appointments';
  const book = (extra: object = {}, actor = user) =>
    ctx
      .http()
      .post(appointments)
      .set(actor.auth)
      .send({
        staffId,
        serviceId: service.id,
        start: at(10),
        allowOutsideHours: true,
        customer,
        ...extra,
      });
  return { base, appointments, staffId, staff, book };
}

async function member(role: 'staff' | 'manager') {
  const user = await signUp(ctx, role + '@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      role,
      locations: { create: { locationId } },
    },
  });
  if (role === 'staff')
    await ctx.prisma.staffMember.update({
      where: { id: a.staffId },
      data: { userId: user.userId },
    });
  return user;
}

async function secondBranch() {
  const { body } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/locations`)
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Barber North' })
    .expect(201);
  return branch(owner, orgId, body.id);
}

const snapshot = async () => ({
  visits: await ctx.prisma.appointment.findMany({
    orderBy: { id: 'asc' },
    include: { events: { orderBy: { id: 'asc' } } },
  }),
  customers: await ctx.prisma.customer.findMany({ orderBy: { id: 'asc' } }),
  messages: await ctx.prisma.notificationOutbox.count(),
});

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  day = addDays(localToday(Date.now(), tz), 3);
  a = await branch(owner, orgId, locationId);
});

const past = () => ({
  start: at(12, addDays(localToday(Date.now(), tz), -1)),
  alreadyHappened: true,
});

it('limits the manager to the assigned branch for booking, moving, cancelling, payment and no-show', async () => {
  const manager = await member('manager');
  await a.book({}, manager).expect(201);
  const otherOwner = await signUp(ctx, 'other@example.com');
  const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
  for (const salon of [
    await secondBranch(),
    await branch(otherOwner, other.orgId, other.locationId),
  ]) {
    const { body: visit } = await salon.book().expect(201);
    const { body: done } = await salon.book(past()).expect(201);
    const before = await snapshot();
    await salon.book({ start: at(14) }, manager).expect(404);
    for (const url of [salon.appointments, a.appointments]) {
      const post = (id: string, action: string, data: object) =>
        ctx.http().post(`${url}/${id}/${action}`).set(manager.auth).send(data).expect(404);
      await post(visit.id, 'reschedule', {
        version: visit.version,
        start: at(14),
        allowOutsideHours: true,
      });
      await post(visit.id, 'cancel', { version: visit.version, reason: 'Change' });
      await post(done.id, 'payment', { version: done.version, paid: true });
      await post(done.id, 'status', { version: done.version, status: 'no_show' });
    }
    expect(await snapshot()).toEqual(before);
  }
});

it('uses the same client scope for booking by id as for reading a card, including across branches', async () => {
  const b = await secondBranch();
  const manager = await member('manager');
  const { body: visit } = await b.book().expect(201);
  const customerId = visit.customer.id;
  const card = `/v1/organizations/${orgId}/customers/${customerId}`;
  const repeat = { customer: undefined, customerId };
  await ctx.http().get(card).set(manager.auth).expect(404);
  const before = await snapshot();
  await a.book(repeat, manager).expect(404);
  expect(await snapshot()).toEqual(before);
  // The owner serves both branches. Once the client visits A, its manager can rebook them.
  await a.book(repeat).expect(201);
  await ctx.http().get(card).set(manager.auth).expect(200);
  await a.book({ ...repeat, start: at(14) }, manager).expect(201);
});

it('keeps a colleague’s visit, tip and client separate while allowing own repeat bookings', async () => {
  const specialist = await member('staff');
  const staffId = await a.staff('Kasia');
  const { body: visit } = await a.book({ staffId }).expect(201);
  const { body: done } = await a.book({ ...past(), staffId }).expect(201);
  // Two distinct clients explicitly share this number. Serving one cannot grant access to the other.
  const { body: second } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/customers`)
    .set(owner.auth)
    .send({ ...customer, allowDuplicatePhone: true })
    .expect(201);
  const { body: own } = await a.book({ customer: undefined, customerId: second.id }).expect(201);
  expect(own.customer.id).not.toBe(visit.customer.id);
  await ctx
    .http()
    .put(a.base + '/staff/' + a.staffId + '/working-hours')
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const url = a.appointments + '/' + visit.id;
  const before = await snapshot();
  // The visit is in the calendar to look at; nothing of it can be changed.
  await ctx.http().get(url).set(specialist.auth).expect(200);
  await ctx
    .http()
    .post(url + '/reschedule')
    .set(specialist.auth)
    .send({ version: visit.version, staffId: a.staffId, start: at(13) })
    .expect(403);
  await ctx
    .http()
    .put(a.appointments + '/' + done.id + '/tip')
    .set(specialist.auth)
    .send({ version: done.version, tipGrosze: 500 })
    .expect(403);
  const repeat = (customerId: string) =>
    a.book(
      { customer: undefined, customerId, start: at(14), allowOutsideHours: false },
      specialist,
    );
  await repeat(visit.customer.id).expect(404);
  expect(await snapshot()).toEqual(before);
  await repeat(own.customer.id).expect(201);
});

it('intersects the calendar staff filter with the visits the specialist may see', async () => {
  const specialist = await member('staff');
  const staffId = await a.staff('Kasia');
  await a.book({ staffId }).expect(201);
  const { body: own } = await a.book().expect(201);
  const filter = (id: string) =>
    ctx
      .http()
      .get(a.base + '/calendar')
      .query({ from: day, to: day, staffId: id })
      .set(specialist.auth)
      .expect(200);
  expect((await filter(a.staffId)).body.appointments).toMatchObject([{ id: own.id }]);
  expect((await filter(staffId)).body).toMatchObject({
    staff: [{ id: staffId }],
    appointments: [{ staff: { id: staffId } }],
  });
  await ctx.prisma.membership.updateMany({
    where: { userId: specialist.userId },
    data: { permissionOverrides: { viewAllAppointments: false } },
  });
  expect((await filter(a.staffId)).body.appointments).toMatchObject([{ id: own.id }]);
  expect((await filter(staffId)).body).toMatchObject({ staff: [], appointments: [] });
});

const erase = (customerId: string) =>
  ctx
    .http()
    .post(`/v1/organizations/${orgId}/customers/${customerId}/anonymize`)
    .set(owner.auth)
    .send({ version: 1 });

it('does not save a new appointment while the owner is erasing the selected card', async () => {
  const { body: card } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/customers`)
    .set(owner.auth)
    .send(customer)
    .expect(201);
  const requests: Promise<Response>[] = [];
  await ctx.prisma.$transaction(
    async (tx) => {
      // Pause erasure after it locks the card, then let the booking reach that same lock.
      await tx.$executeRaw`LOCK TABLE cancellation_guard_release IN SHARE MODE`;
      const waiting = () => ctx.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'
      AND (query LIKE '%cancellation_guard_release%' OR query LIKE '%customer%')`;
      requests.push(erase(card.id).then((r) => r));
      await expect.poll(waiting, { timeout: 3000 }).toHaveLength(1);
      requests.push(
        a.book({ customer: undefined, customerId: card.id, note: customer.phone }).then((r) => r),
      );
      await expect.poll(waiting, { timeout: 3000 }).toHaveLength(2);
    },
    { timeout: 10000 },
  );
  const [erased, booked] = await Promise.all(requests);
  expect(erased!.status).toBe(200);
  expect(booked!.status).toBe(409);
  expectError(booked!.body, 'CUSTOMER_ANONYMIZED');
  expect(await ctx.prisma.appointment.count()).toBe(0);
});

it('keeps an erased client’s old visit in history without turning it into a future booking', async () => {
  const { body: visit } = await a.book({ note: customer.phone }).expect(201);
  // Confirmed visit that ended just before erasure, before the background job runs.
  await ctx.prisma.appointment.update({
    where: { id: visit.id },
    data: timesFor(Date.now() - 3600000, { durationMinutes: 30, bufferMinutes: 0 }),
  });
  const customerId = visit.customer.id;
  await erase(customerId).expect(200);
  const url = a.appointments + '/' + visit.id;
  const history = await ctx.http().get(url).set(owner.auth).expect(200);
  expect(history.body).toMatchObject({ customer: { name: '—', phone: '' }, note: null });
  const before = await snapshot();
  const repeat = await a.book({ customer: undefined, customerId }).expect(409);
  expectError(repeat.body, 'CUSTOMER_ANONYMIZED');
  const moved = await ctx
    .http()
    .post(url + '/reschedule')
    .set(owner.auth)
    .send({ version: visit.version, start: at(13), allowOutsideHours: true })
    .expect(409);
  expectError(moved.body, 'CUSTOMER_ANONYMIZED');
  expect(await snapshot()).toEqual(before);
});

it('rejects a 5000-character note and preserves emoji in a valid note', async () => {
  await a.book({ note: 'a'.repeat(4999) + '🙂' }).expect(400);
  expect(await ctx.prisma.appointment.count()).toBe(0);
  const note = 'a'.repeat(498) + '🙂';
  expect((await a.book({ note }).expect(201)).body.note).toBe(note);
});

it('requires an offset in the spring gap and displays the actual Warsaw time of an ISO instant', async () => {
  const { body: visit } = await a.book().expect(201);
  const move = (start: string) =>
    ctx
      .http()
      .post(a.appointments + '/' + visit.id + '/reschedule')
      .set(owner.auth)
      .send({ version: visit.version, start, allowOutsideHours: true });
  await move('2030-03-31T02:30:00').expect(400);
  const { body } = await move('2030-03-31T02:30:00+01:00').expect(200);
  expect(body).toMatchObject({ start: '2030-03-31T01:30:00.000Z', time: '03:30' });
});
