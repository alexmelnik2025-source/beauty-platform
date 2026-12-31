import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AppointmentWriter } from '../src/booking/appointment-writer';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  drainNow,
  outboxRows,
  SALON_EMAIL,
  setUpSalon,
  subjects,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

/** J065: repeated, simultaneous and interrupted changes of a booked visit. */

let ctx: TestContext;
let salon: Salon;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  day = dayAhead(3);
});

const moveByLink = (token: string, start: string, staffId?: string) =>
  ctx.http().post(`/v1/public/appointments/${token}/reschedule`).send({ start, staffId });

const moveInSalon = (id: string, body: object) =>
  ctx
    .http()
    .post(`${salon.base}/appointments/${id}/reschedule`)
    .set(salon.owner.auth)
    .send({ staffId: salon.staffId, ...body });

const saved = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });

const moves = (id: string) =>
  ctx.prisma.appointmentEvent.count({ where: { appointmentId: id, type: 'rescheduled' } });

it('a client repeating the same move changes nothing and nobody is told twice', async () => {
  const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
  const first = await moveByLink(manageToken, at(day, 12)).expect(200);
  await drainNow(ctx);
  const told = [subjects(ctx, CLIENT.email), subjects(ctx, SALON_EMAIL)];
  const before = await saved(appointmentId);

  // The answer was lost on the way to the phone, so it asks for the same time again.
  for (const staffId of [undefined, salon.staffId]) {
    const again = await moveByLink(manageToken, at(day, 12), staffId).expect(200);
    expect(again.body).toEqual(first.body);
  }
  await drainNow(ctx);
  expect(await saved(appointmentId)).toEqual(before);
  // Every move counts in the salon's cancellation guard.
  expect(await moves(appointmentId)).toBe(1);
  expect([subjects(ctx, CLIENT.email), subjects(ctx, SALON_EMAIL)]).toEqual(told);

  // The same time with another specialist is a real change.
  await moveByLink(manageToken, at(day, 12), salon.otherStaffId).expect(200);
  expect(await saved(appointmentId)).toMatchObject({ staffId: salon.otherStaffId });
  expect(await moves(appointmentId)).toBe(2);
});

it('two visits moved to one free time at once: one moves, the other stays where it was', async () => {
  const a = await bookInSalon(ctx, salon, at(day, 10));
  const b = await bookInSalon(ctx, salon, at(day, 11));
  const results = await Promise.all(
    [a, b].map((v) => moveInSalon(v.id, { version: v.version, start: at(day, 14) })),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expectError(results.find((r) => r.status === 409)!.body, 'SLOT_TAKEN');
  const starts = [(await saved(a.id)).startAt, (await saved(b.id)).startAt].map((d) =>
    d.toISOString(),
  );
  expect(starts.filter((s) => s === at(day, 14))).toHaveLength(1);
  expect(starts.filter((s) => s === at(day, 10) || s === at(day, 11))).toHaveLength(1);
});

it('moved by the salon and cancelled by the client at once: exactly one happens', async () => {
  const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
  const { version } = await saved(appointmentId);
  const [moved, cancelled] = await Promise.all([
    moveInSalon(appointmentId, { version, start: at(day, 15) }),
    ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}),
  ]);
  const visit = await saved(appointmentId);
  if (cancelled.status === 200 && moved.status === 200) {
    // One after the other: the client cancelled the visit already moved.
    expect(visit).toMatchObject({ status: 'cancelled', version: version + 2 });
  } else {
    expect([moved.status, cancelled.status].filter((s) => s === 200)).toHaveLength(1);
    expect(visit.version).toBe(version + 1);
    expect(visit.status).toBe(cancelled.status === 200 ? 'cancelled' : 'confirmed');
  }
  const free = visit.status === 'cancelled' ? 201 : 409;
  const next = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId: salon.staffId,
      start: visit.startAt.toISOString(),
      customer: { name: 'Ewa', phone: '+48600000009' },
    });
  expect(next.status).toBe(free);
});

it('a failure in the middle of a move leaves the old time, the reminders and no e-mail', async () => {
  const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
  await drainNow(ctx);
  const before = [await saved(appointmentId), await outboxRows(ctx, appointmentId)];
  const event = vi
    .spyOn(ctx.app.get(AppointmentWriter), 'event')
    .mockRejectedValueOnce(new Error('connection lost'));
  try {
    await moveByLink(manageToken, at(day, 12)).expect(500);
  } finally {
    event.mockRestore();
  }
  expect([await saved(appointmentId), await outboxRows(ctx, appointmentId)]).toEqual(before);
  await moveByLink(manageToken, at(day, 12)).expect(200);
});

it('a visit across the autumn clock change keeps its length and its buffer', async () => {
  // 31 October 2027: 03:00 becomes 02:00 in Warsaw.
  await ctx.prisma.service.update({
    where: { id: salon.serviceId },
    data: { durationMinutes: 120, bufferMinutes: 15 },
  });
  const night = await bookInSalon(ctx, salon, '2027-10-30T23:30:00.000Z');
  expect(await saved(night.id)).toMatchObject({
    startAt: new Date('2027-10-30T23:30:00.000Z'),
    endAt: new Date('2027-10-31T01:30:00.000Z'),
    blockedUntil: new Date('2027-10-31T01:45:00.000Z'),
  });
  const next = (start: string) =>
    ctx
      .http()
      .post(`${salon.base}/appointments`)
      .set(salon.owner.auth)
      .send({
        serviceId: salon.serviceId,
        staffId: salon.staffId,
        start,
        allowOutsideHours: true,
        customer: { name: 'Ewa', phone: '+48600000009' },
      });
  expectError((await next('2027-10-31T01:40:00.000Z').expect(409)).body, 'SLOT_TAKEN');
  await next('2027-10-31T01:45:00.000Z').expect(201);
});
