import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 22: the salon chooses how many hours before the visit the reminder goes (0 = none). */

const TZ = 'Europe/Warsaw';

let ctx: TestContext;
let owner: SignedInUser;
let location: string;
let base: string;
let serviceId: string;
let staffId: string;
let hour = 9;
let orgId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  hour = 9;
  owner = await signUp(ctx, 'owner@example.com');
  const created = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = created.orgId;
  location = `/v1/organizations/${created.orgId}/locations/${created.locationId}`;
  base = location;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
});

async function setReminder(hours: number, expected = 200) {
  const current = await ctx.http().get(location).set(owner.auth).expect(200);
  return ctx
    .http()
    .patch(location)
    .set(owner.auth)
    .send({ version: current.body.version, reminderHoursBefore: hours })
    .expect(expected);
}

/** Books a future visit from the cabinet; returns its start and the queued reminder. */
async function book(daysAhead = 5): Promise<{ id: string; start: number; reminder: Date | null }> {
  const start = zonedToInstant(addDays(localToday(Date.now(), TZ), daysAhead), hour++ * 60, TZ);
  const booked = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: new Date(start).toISOString(),
      allowOutsideHours: true,
      customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
    })
    .expect(201);
  const row = await ctx.prisma.notificationOutbox.findFirst({
    where: {
      type: 'client_reminder',
      status: 'pending',
      payload: { path: ['appointmentId'], equals: booked.body.id },
    },
  });
  return { id: booked.body.id, start, reminder: row?.nextAttemptAt ?? null };
}

describe('reminder before the visit', () => {
  it('3 hours by default, as many hours as the salon chose, or none', async () => {
    const created = await ctx.http().get(location).set(owner.auth).expect(200);
    expect(created.body).toMatchObject({ reminderHoursBefore: 3, reminderDaysBefore: 3 });
    const daily = await book();
    expect(daily.reminder?.getTime()).toBe(daily.start - 3 * 3_600_000);

    const saved = await setReminder(2);
    expect(saved.body.reminderHoursBefore).toBe(2);
    const short = await book();
    expect(short.reminder?.getTime()).toBe(short.start - 2 * 3_600_000);

    await setReminder(0);
    expect((await book()).reminder).toBeNull();
  });

  it('only the listed values', async () => {
    await setReminder(5, 400);
    await setReminder(-1, 400);
    await setReminder(72, 400);
    await setReminder(48);
  });

  it('a visit too soon for the reminder gets none', async () => {
    await setReminder(48);
    const day = addDays(localToday(Date.now(), TZ), 1);
    const start = zonedToInstant(day, 23 * 60, TZ);
    // Tomorrow is always less than 48 hours away.
    expect(start - Date.now()).toBeLessThan(48 * 3_600_000);
    const booked = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId,
        start: new Date(start).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
      })
      .expect(201);
    const queued = await ctx.prisma.notificationOutbox.count({
      where: {
        type: 'client_reminder',
        payload: { path: ['appointmentId'], equals: booked.body.id },
      },
    });
    expect(queued).toBe(0);
  });
});

const makeQueueDue = () =>
  ctx.prisma
    .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending'`;

describe('reminder and visit e-mails (task 623)', () => {
  it('a change that keeps the time (a discount, a note) keeps the reminder; the subject does not say "tomorrow"', async () => {
    await setReminder(2);
    const visit = await book();
    // As a tier discount or coupon does: a new version, the same time.
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { version: { increment: 1 } },
    });
    await makeQueueDue();
    await ctx.app.get(OutboxService).drain();
    const reminder = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_reminder', payload: { path: ['appointmentId'], equals: visit.id } },
    });
    expect(reminder.status).toBe('sent');
    const subjects = ctx.mail.allTo('jan@example.com').map((m) => m.subject);
    expect(subjects.some((t) => t.includes('Przypomnienie o wizycie'))).toBe(true);
    expect(subjects.some((t) => t.includes('jutrzejszej'))).toBe(false);
  });

  it('a confirmation delayed until after the visit was cancelled is not sent', async () => {
    const visit = await book();
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { status: 'cancelled' },
    });
    await makeQueueDue();
    await ctx.app.get(OutboxService).drain();
    const subjects = ctx.mail.allTo('jan@example.com').map((m) => m.subject);
    expect(subjects.some((t) => t.includes('Wizyta potwierdzona'))).toBe(false);
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: {
        type: 'client_confirmation',
        payload: { path: ['appointmentId'], equals: visit.id },
      },
    });
    expect(row.status).toBe('skipped');
  });

  it("the specialist's e-mail has the client's phone only with the contacts permission", async () => {
    const kasia = await signUp(ctx, 'kasia@example.com', 'Kasia');
    const membership = await ctx.prisma.membership.create({
      data: { userId: kasia.userId, organizationId: orgId, role: 'staff' },
    });
    await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: kasia.userId } });
    const visit = await book();
    const newBooking = async () => {
      ctx.mail.clear();
      await ctx.prisma.notificationOutbox.create({
        data: {
          type: 'salon_new_booking',
          payload: { appointmentId: visit.id, version: 1 },
          nextAttemptAt: new Date(Date.now() - 1000),
          dedupeKey: `test:${Math.random()}`,
        },
      });
      await ctx.app.get(OutboxService).drain();
      return {
        kasia: ctx.mail.lastTo('kasia@example.com')!.text,
        owner: ctx.mail.lastTo('owner@example.com')!.text,
      };
    };
    const hidden = await newBooking();
    expect(hidden.owner).toContain('Jan Nowak, +48600000002');
    expect(hidden.kasia).toContain('Jan Nowak');
    expect(hidden.kasia).not.toContain('600000002');

    await ctx.prisma.membership.update({
      where: { id: membership.id },
      data: { permissionOverrides: { viewClientContacts: true } },
    });
    expect((await newBooking()).kasia).toContain('Jan Nowak, +48600000002');
  });
});

describe('the two service reminders', () => {
  const stages = ['client_reminder', 'client_reminder_days'];
  const reminders = (id: string) =>
    ctx.prisma.notificationOutbox.findMany({
      where: { type: { in: stages }, payload: { path: ['appointmentId'], equals: id } },
      orderBy: { nextAttemptAt: 'asc' },
    });

  it('schedules each stage once, skips elapsed stages and respects each switch', async () => {
    const visit = await book();
    const outbox = ctx.app.get(OutboxService);
    await ctx.prisma.$transaction((tx) => outbox.enqueueReminder(tx, visit));
    const queued = await reminders(visit.id);
    expect(queued.map((r) => r.type)).toEqual(['client_reminder_days', 'client_reminder']);
    expect(queued[0]!.nextAttemptAt.getTime()).toBe(
      zonedToInstant(addDays(localToday(visit.start, TZ), -3), 9 * 60, TZ),
    );
    expect(queued[1]!.nextAttemptAt.getTime()).toBe(visit.start - 3 * 3600000);
    const soon = await book(1);
    expect((await reminders(soon.id)).map((r) => r.type)).toEqual(['client_reminder']);
    await setReminder(0);
    expect((await reminders((await book()).id)).map((r) => r.type)).toEqual([
      'client_reminder_days',
    ]);
    const settings = await ctx.http().get(location).set(owner.auth);
    await ctx
      .http()
      .patch(location)
      .set(owner.auth)
      .send({
        version: settings.body.version,
        reminderDaysBefore: 0,
        reminderHoursBefore: 2,
      })
      .expect(200);
    expect(
      (await reminders(visit.id)).filter((r) => r.status === 'pending').map((r) => r.type),
    ).toEqual(['client_reminder']);
    expect((await reminders((await book()).id)).map((r) => r.type)).toEqual(['client_reminder']);
  });

  it('renders reserved products in both emails, confirms once and rejects the old time after a move', async () => {
    const visit = await book();
    const appointment = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    const reserved = {
      appointmentId: visit.id,
      locationId: appointment.locationId,
      quantity: 2,
      unitPriceGrosze: 2500,
    };
    await ctx.prisma.productReservation.createMany({
      data: [
        { ...reserved, name: 'Pomada' },
        { ...reserved, name: 'Olej', status: 'cancelled' },
      ],
    });
    await makeQueueDue();
    await ctx.app.get(OutboxService).drain();
    const letters = ctx.mail
      .allTo('jan@example.com')
      .filter((m) => m.subject.includes('Przypomnienie'));
    expect(letters).toHaveLength(2);
    for (const letter of letters) {
      expect(letter.text).toContain('Czeka na Ciebie w salonie: Pomada × 2');
      expect(letter.text).not.toContain('Olej');
    }
    const first = letters.find((m) => m.text.includes('Potwierdzam wizytę'))!;
    for (const label of ['Potwierdzam wizytę', 'Zmień termin', 'Odwołaj'])
      expect(first.outgoing.html).toContain('>' + label + '</a>');
    const second = letters.find((m) => m !== first)!;
    expect(second.text).toMatch(/Adres: .+/);
    expect(second.text).toMatch(/Jak dojechać:\nhttps:\/\/www.google.com\/maps\/dir\//);
    const url = new URL(first.text.match(/Potwierdzam wizytę:\n(\S+)/)![1]!);
    const endpoint = '/v1/public/appointments/' + url.pathname.split('/').pop() + '/attendance';
    const attend = () =>
      ctx
        .http()
        .post(endpoint)
        .send({ start: url.searchParams.get('start') });
    const detail = () =>
      ctx
        .http()
        .get(base + '/appointments/' + visit.id)
        .set(owner.auth);
    await attend().expect(204);
    const confirmedAt = (await detail()).body.clientConfirmedAt;
    expect(confirmedAt).toEqual(expect.any(String));
    await attend().expect(204);
    expect((await detail()).body.clientConfirmedAt).toBe(confirmedAt);
    const moved = await ctx
      .http()
      .post(base + '/appointments/' + visit.id + '/reschedule')
      .set(owner.auth)
      .send({
        version: appointment.version,
        start: new Date(visit.start + 3600000).toISOString(),
        allowOutsideHours: true,
      })
      .expect(200);
    expect(moved.body.clientConfirmedAt).toBeNull();
    await attend().expect(409);
    expect((await reminders(visit.id)).filter((r) => r.status === 'pending')).toHaveLength(2);
    await ctx
      .http()
      .post(base + '/appointments/' + visit.id + '/cancel')
      .set(owner.auth)
      .send({ version: moved.body.version, reason: 'Cancelled' })
      .expect(200);
    await makeQueueDue();
    await ctx.app.get(OutboxService).drain();
    expect((await reminders(visit.id)).filter((r) => r.status === 'skipped')).toHaveLength(2);
    expect(
      ctx.mail.allTo('jan@example.com').filter((m) => m.subject.includes('Przypomnienie')),
    ).toHaveLength(2);
  });
});

it('keeps future visits at the same local time and refreshes both reminders when the salon changes zone', async () => {
  const first = await book();
  const second = await book();
  const day = localToday(first.start, TZ);
  const timezone = 'Europe/London';
  const save = (version: number, zone: string) =>
    ctx.http().patch(location).set(owner.auth).send({ version, timezone: zone }).expect(200);
  await save(1, timezone);
  for (const [visit, hour] of [
    [first, 9],
    [second, 10],
  ] as const) {
    const start = zonedToInstant(day, hour * 60, timezone);
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    expect(row).toMatchObject({
      startAt: new Date(start),
      endAt: new Date(start + 30 * 60_000),
      blockedUntil: new Date(start + 30 * 60_000),
    });
    const reminders = await ctx.prisma.notificationOutbox.findMany({
      where: {
        status: 'pending',
        type: { in: ['client_reminder', 'client_reminder_days'] },
        payload: { path: ['appointmentId'], equals: visit.id },
      },
      orderBy: { nextAttemptAt: 'asc' },
    });
    expect(reminders.map((r) => r.nextAttemptAt)).toEqual([
      new Date(zonedToInstant(addDays(day, -3), hour * 60, timezone)),
      new Date(start - 3 * 3_600_000),
    ]);
  }
  await save(2, TZ);
  expect(
    (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: first.id } })).startAt.getTime(),
  ).toBe(first.start);
});

it('rolls back the zone and all visits if the new local time is blocked', async () => {
  const first = await book();
  const second = await book();
  const { locationId } = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: first.id },
  });
  // Moving west shifts both instants later. The second visit moves first.
  const day = localToday(first.start, TZ);
  const timezone = 'America/New_York';
  const start = zonedToInstant(day, 9 * 60, timezone);
  await ctx.prisma.timeBlock.create({
    data: { locationId, staffId, startAt: new Date(start), endAt: new Date(start + 30 * 60_000) },
  });
  const result = await ctx
    .http()
    .patch(location)
    .set(owner.auth)
    .send({ version: 1, timezone })
    .expect(409);
  expect(result.body.error.code).toBe('SLOT_TAKEN');
  expect((await ctx.http().get(location).set(owner.auth).expect(200)).body).toMatchObject({
    version: 1,
    timezone: TZ,
  });
  for (const visit of [first, second]) {
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    ).toMatchObject({ startAt: new Date(visit.start), version: 1 });
  }
});
