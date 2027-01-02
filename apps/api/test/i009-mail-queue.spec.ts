import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { SEND_TIMEOUT_MS } from '../src/mail/mail.service';
import {
  at,
  atSalonHour,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  drainDue,
  outboxRows,
  setUpSalon,
  subjects,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let outbox: OutboxService;

function makeDue(type: string, time = 0) {
  return ctx.prisma.notificationOutbox.updateMany({
    where: { type, status: 'pending' },
    data: { nextAttemptAt: new Date(time) },
  });
}

function rejectAddress(email: string) {
  const send = ctx.mail.send.bind(ctx.mail);
  return vi.spyOn(ctx.mail, 'send').mockImplementation(async (message, options) => {
    if (message.to === email) throw new Error('Mailbox busy');
    await send(message, options);
  });
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeAll(async () => {
  ctx = await createTestApp();
  outbox = ctx.app.get(OutboxService);
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  ctx.mail.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await ctx.app.close();
});

it('keeps the booking and lets the next poll deliver another visit during a slow send', async () => {
  const started = gate();
  const reply = gate();
  const send = ctx.mail.send.bind(ctx.mail);
  const spy = vi.spyOn(ctx.mail, 'send').mockImplementationOnce(async (message, options) => {
    started.resolve();
    await reply.promise;
    await send(message, options);
  });
  const first = await bookInSalon(ctx, salon, at(dayAhead(6), 10));
  const cycle = outbox['tick']();
  try {
    await started.promise;
    const second = await bookInSalon(ctx, salon, at(dayAhead(6), 11), CLIENT);
    await outbox['tick']();
    expect(ctx.mail.allTo(CLIENT.email)).toHaveLength(1);
    expect(
      await ctx.prisma.appointment.count({
        where: { id: { in: [first.id, second.id] }, status: 'confirmed' },
      }),
    ).toBe(2);
  } finally {
    reply.resolve();
    await cycle;
  }
  expect(ctx.mail.allTo('jan@example.com')).toHaveLength(1);
  expect(spy).toHaveBeenCalledTimes(2);
});

it('releases a silent provider after the send deadline and retries with the same key', async () => {
  const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 10));
  const silence = gate();
  const spy = vi.spyOn(ctx.mail, 'send').mockImplementationOnce(() => silence.promise);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const cycle = drainDue(ctx);
  try {
    await vi.waitFor(() => expect(spy).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS + 1);
    await vi.waitFor(async () => {
      const row = (await outboxRows(ctx, visit.id)).find((r) => r.type === 'client_confirmation');
      expect(row).toMatchObject({ status: 'pending', attempts: 1, lockedUntil: null });
      expect(row!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });
  } finally {
    vi.useRealTimers();
    silence.resolve();
    await cycle;
  }
  await makeDue('client_confirmation');
  await Promise.all([drainDue(ctx), drainDue(ctx)]);
  expect(spy).toHaveBeenCalledTimes(2);
  expect(spy.mock.calls[0]![1]?.idempotencyKey).toEqual(expect.any(String));
  expect(spy.mock.calls[1]![1]).toEqual(spy.mock.calls[0]![1]);
  expect(ctx.mail.allTo('jan@example.com')).toHaveLength(1);
});

it('does not send a reminder ahead of the confirmation waiting for retry', async () => {
  ctx.mail.failNext(1);
  const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 10));
  await drainDue(ctx);
  await makeDue('client_reminder_days');
  await drainDue(ctx);
  expect(subjects(ctx, 'jan@example.com')).toEqual([]);
  expect(await outboxRows(ctx, visit.id)).toContainEqual(
    expect.objectContaining({ type: 'client_reminder_days', attempts: 0 }),
  );
  await makeDue('client_confirmation', 1);
  await atSalonHour(12, () => Promise.all([drainDue(ctx), drainDue(ctx)]));
  expect(subjects(ctx, 'jan@example.com')).toEqual([
    expect.stringMatching(/^Wizyta potwierdzona/),
    expect.stringMatching(/^Przypomnienie/),
  ]);
});

it('delivers to the other salon addresses immediately and retries only the rejected address', async () => {
  const { appointmentId } = await bookOnline(ctx, salon, at(dayAhead(6), 10));
  ctx.mail.clear();
  const spy = rejectAddress(salon.manager.email);
  await drainDue(ctx);
  for (const to of [salon.owner.email, salon.kasia.email, CLIENT.email])
    expect(ctx.mail.allTo(to), to).toHaveLength(1);
  expect(ctx.mail.allTo(salon.manager.email)).toHaveLength(0);
  expect(await outboxRows(ctx, appointmentId)).toContainEqual(
    expect.objectContaining({ type: 'salon_new_booking', status: 'pending', attempts: 1 }),
  );
  expect(spy).toHaveBeenCalledTimes(4);
  spy.mockRestore();
  const retry = vi.spyOn(ctx.mail, 'send');
  await makeDue('salon_new_booking');
  await Promise.all([drainDue(ctx), drainDue(ctx)]);
  // Count actual requests too: ordinary SMTP need not deduplicate provider keys.
  expect(retry.mock.calls.map(([m]) => m.to)).toEqual([salon.manager.email]);
  expect(ctx.mail.allTo(salon.manager.email)).toHaveLength(1);
});

it('keeps a salon move behind the retried booking without delaying the client', async () => {
  const day = dayAhead(6);
  const { manageToken } = await bookOnline(ctx, salon, at(day, 10));
  ctx.mail.clear();
  const spy = rejectAddress(salon.owner.email);
  await drainDue(ctx);
  spy.mockRestore();
  await ctx
    .http()
    .post(`/v1/public/appointments/${manageToken}/reschedule`)
    .send({ start: at(day, 12) })
    .expect(200);
  await drainDue(ctx);
  expect(subjects(ctx, CLIENT.email)).toHaveLength(2);
  expect(subjects(ctx, salon.owner.email)).toEqual([]);
  await makeDue('salon_new_booking');
  await Promise.all([drainDue(ctx), drainDue(ctx)]);
  expect(subjects(ctx, salon.owner.email)).toEqual([
    expect.stringMatching(/^Nowa rezerwacja/),
    expect.stringMatching(/^Klient zmienił termin/),
  ]);
});

it('does not deliver a cancellation before an in-flight confirmation', async () => {
  const { manageToken } = await bookOnline(ctx, salon, at(dayAhead(6), 10));
  ctx.mail.clear();
  const started = gate();
  const reply = gate();
  const send = ctx.mail.send.bind(ctx.mail);
  vi.spyOn(ctx.mail, 'send').mockImplementation(async (message, options) => {
    if (message.to === CLIENT.email && message.subject.startsWith('Wizyta potwierdzona')) {
      started.resolve();
      await reply.promise;
    }
    await send(message, options);
  });
  const first = drainDue(ctx);
  try {
    await started.promise;
    await ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}).expect(200);
    await drainDue(ctx);
    expect(subjects(ctx, CLIENT.email)).toEqual([]);
  } finally {
    reply.resolve();
    await first;
  }
  expect(subjects(ctx, CLIENT.email)).toEqual([
    expect.stringMatching(/^Wizyta potwierdzona/),
    expect.stringMatching(/^Wizyta odwołana/),
  ]);
});

it('drops a delayed salon move when the client has already cancelled', async () => {
  const day = dayAhead(6);
  const { manageToken } = await bookOnline(ctx, salon, at(day, 10));
  await drainDue(ctx);
  ctx.mail.clear();
  const url = `/v1/public/appointments/${manageToken}`;
  await ctx
    .http()
    .post(`${url}/reschedule`)
    .send({ start: at(day, 12) })
    .expect(200);
  const spy = rejectAddress(salon.owner.email);
  await drainDue(ctx);
  spy.mockRestore();
  await ctx.http().post(`${url}/cancel`).send({}).expect(200);
  await drainDue(ctx);
  expect(subjects(ctx, salon.owner.email)).toEqual([expect.stringMatching(/^Klient odwołał/)]);
  await makeDue('salon_client_rescheduled');
  await drainDue(ctx);
  expect(subjects(ctx, salon.owner.email)).toHaveLength(1);
});

it('rejects a cancellation from another salon without changing the visit or its pending retry', async () => {
  const owner = await signUp(ctx, 'other-owner@example.com');
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 10));
  ctx.mail.failNext(1);
  await drainDue(ctx);
  const snapshot = async () => ({
    visit: await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    rows: await outboxRows(ctx, visit.id),
  });
  const before = await snapshot();
  expect(before.rows).toContainEqual(
    expect.objectContaining({ type: 'client_confirmation', attempts: 1, status: 'pending' }),
  );
  await ctx
    .http()
    .post(
      `/v1/organizations/${other.orgId}/locations/${other.locationId}/appointments/${visit.id}/cancel`,
    )
    .set(owner.auth)
    .send({ version: visit.version, reason: 'Closed' })
    .expect(404);
  expect(await snapshot()).toEqual(before);
});
