import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { drainNow } from './audit-notif-helpers';
import { timesFor } from '../src/booking/appointment-writer';
import { AutoCompleteService } from '../src/booking/auto-complete.service';
import { OutboxService, SimulatedCrash } from '../src/booking/outbox.service';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const TZ = 'Europe/Warsaw';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let outbox: OutboxService;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let staffIds: string[];
/** A day 3 days ahead: inside the 30-day horizon, beyond the 1-hour lead time. */
let day: string;

const at = (date: string, hh: number, mm = 0): string =>
  new Date(zonedToInstant(date, hh * 60 + mm, TZ)).toISOString();

beforeAll(async () => {
  ctx = await createTestApp();
  outbox = ctx.app.get(OutboxService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  ({ orgId, locationId, slug } = org);
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 45, bufferMinutes: 15, priceGrosze: 8000 })
    .expect(201);
  serviceId = service.body.id;
  staffIds = [];
  for (const name of ['Kasia', 'Ola', 'Piotr']) {
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: name, serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${staff.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    staffIds.push(staff.body.id);
  }
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

// ── Helpers ───────────────────────────────────────────

const hold = (start: string, staffId?: string, extra: Record<string, unknown> = {}) =>
  ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, start, ...(staffId ? { staffId } : {}), ...extra });

const sendCode = (holdId: string, holdToken: string, client = CLIENT) =>
  ctx
    .http()
    .post(`/v1/public/holds/${holdId}/code`)
    .send({ holdToken, ...client });

function lastCode(email = CLIENT.email): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

const confirm = (holdId: string, holdToken: string, code: string) =>
  ctx.http().post(`/v1/public/holds/${holdId}/confirm`).send({ holdToken, code });

async function book(start: string, staffId = staffIds[0]) {
  const h = await hold(start, staffId).expect(201);
  await sendCode(h.body.holdId, h.body.holdToken).expect(202);
  const c = await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(200);
  return { holdId: h.body.holdId as string, manageToken: c.body.manageToken as string };
}

it('does not claim a salon card or its history with an unverified booking phone', async () => {
  const old = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Ada', phone: '+48600100200', note: 'Private' },
  });
  const { holdId } = await book(at(day, 10));
  const visit = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: holdId },
    include: { customer: true },
  });
  expect(visit.customerId).not.toBe(old.id);
  expect(visit.customer).toMatchObject({ email: CLIENT.email, note: null });
  expect(
    await ctx.prisma.customer.count({ where: { organizationId: orgId, phone: old.phone } }),
  ).toBe(2);
});

const publicTimes = async (staffId = staffIds[0]) =>
  (
    await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId, from: day, to: day })
      .expect(200)
  ).body.slots.map((s: { time: string }) => s.time) as string[];

/** Makes everything in the email queue due now (instead of waiting for back-off or reminders). */
const makeQueueDue = () =>
  ctx.prisma
    .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending'`;

// ── Booking flow ──────────────────────────────────────

describe('online booking: hold → code → confirm', () => {
  it('books a slot end to end and notifies client and salon', async () => {
    const h = await hold(at(day, 10), staffIds[0]).expect(201);
    expect(h.body).toMatchObject({ time: '10:00', staffName: 'Kasia', priceGrosze: 8000 });
    // The held slot (and its buffer) is no longer offered.
    expect(await publicTimes()).not.toContain('10:00');

    const code = await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    expect(Date.parse(code.body.codeExpiresAt)).toBeLessThanOrEqual(Date.parse(h.body.expiresAt));
    const done = await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(200);
    expect(done.body.appointment).toMatchObject({ status: 'confirmed', time: '10:00' });

    const appointment = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: h.body.holdId },
      include: { customer: { include: { consents: true } }, events: true },
    });
    expect(appointment.customer).toMatchObject({ email: CLIENT.email, phone: '+48600100200' });
    // Only the booking terms; marketing consent was not given.
    expect(appointment.customer!.consents.map((c) => c.type)).toEqual(['booking_terms']);
    expect(appointment.holdContact).toBeNull();
    expect(appointment.events.map((e) => e.type)).toEqual(['confirmed']);

    // The email queue: confirmation + salon now, 07:00 reminder moved to the previous evening.
    await outbox.drain();
    const toClient = ctx.mail.allTo(CLIENT.email).map((m) => m.subject);
    expect(toClient).toEqual(
      expect.arrayContaining([expect.stringContaining('Wizyta potwierdzona')]),
    );
    expect(ctx.mail.lastTo('owner@example.com')?.subject).toContain('Nowa rezerwacja online');
    const link = ctx.mail.lastTo(CLIENT.email)!.text.match(/\/pl\/m\/(\S+)/)![1]!;
    await ctx.http().get(`/v1/public/appointments/${link}`).expect(200);
    const reminder = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_reminder' },
    });
    expect(reminder.status).toBe('pending');
    expect(reminder.nextAttemptAt.getTime()).toBe(Date.parse(at(addDays(day, -1), 20)));

    // The salon sees it in the calendar.
    const calendar = await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(owner.auth)
      .expect(200);
    expect(calendar.body).toHaveLength(1);
    expect(calendar.body[0]).toMatchObject({ status: 'confirmed', source: 'online' });
  });

  it('refuses a time that is not offered (outside hours, off the slot grid, too soon)', async () => {
    expectError((await hold(at(day, 7)).expect(409)).body, 'SLOT_TAKEN');
    expectError((await hold(at(day, 10, 7)).expect(409)).body, 'SLOT_TAKEN');
    // Within the 1-hour minimum lead time.
    const soon = new Date(Math.ceil((Date.now() + 10 * 60_000) / 900_000) * 900_000).toISOString();
    expectError((await hold(soon).expect(409)).body, 'SLOT_TAKEN');
  });

  it('a date or instant outside the supported years is a 400, not a crash (task 602)', async () => {
    await hold('9999-12-31T23:30:00Z').expect(400);
    await hold('0999-01-01T10:00:00Z').expect(400);
    await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, from: '9999-12-31', to: '9999-12-31' })
      .expect(400);
  });

  it('a wrong code counts attempts; the 6th try is refused even with the right code', async () => {
    const h = await hold(at(day, 11)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    const right = lastCode();
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      expectError(
        (await confirm(h.body.holdId, h.body.holdToken, wrong).expect(400)).body,
        'INVALID_CODE',
      );
    }
    expectError(
      (await confirm(h.body.holdId, h.body.holdToken, right).expect(429)).body,
      'TOO_MANY_ATTEMPTS',
    );
  });

  it('a new code replaces the old one; at most 3 codes per hold', async () => {
    const h = await hold(at(day, 12)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    const first = lastCode();
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    const second = lastCode();
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    expectError(
      (await sendCode(h.body.holdId, h.body.holdToken).expect(429)).body,
      'TOO_MANY_CODES',
    );
    if (first !== lastCode()) {
      expectError(
        (await confirm(h.body.holdId, h.body.holdToken, first).expect(400)).body,
        'INVALID_CODE',
      );
    }
    expect(second).toMatch(/^\d{6}$/);
    await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(200);
  });

  it('requires accepting the booking terms; marketing consent is stored only when ticked', async () => {
    const h = await hold(at(day, 13)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken, {
      ...CLIENT,
      acceptTerms: false as true,
    }).expect(400);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.body.holdId}/code`)
      .send({ holdToken: h.body.holdToken, ...CLIENT, marketingConsent: true })
      .expect(202);
    await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(200);
    const consents = await ctx.prisma.consentRecord.findMany();
    expect(consents.map((c) => c.type).sort()).toEqual(['booking_terms', 'marketing']);
  });

  it('idempotency: a retried request with the same key returns the same hold', async () => {
    const send = (body: object) =>
      ctx
        .http()
        .post(`/v1/public/locations/${slug}/holds`)
        .set('Idempotency-Key', 'mobile-retry-key-1')
        .send(body);
    const body = { serviceId, staffId: staffIds[0], start: at(day, 14) };
    const first = await send(body).expect(201);
    const retry = await send(body).expect(201);
    expect(retry.body.holdId).toBe(first.body.holdId);
    expect(await ctx.prisma.appointment.count()).toBe(1);
    expectError(
      (await send({ ...body, start: at(day, 15) }).expect(422)).body,
      'IDEMPOTENCY_KEY_REUSED',
    );
  });
});

describe('public booking around Warsaw clock changes (E033)', () => {
  // Keep the hold in the future for PostgreSQL's own clock, too.
  const year = new Date().getUTCFullYear() + 1;
  const lastSunday = (month: number) => {
    const end = new Date(Date.UTC(year, month, 0));
    return addDays(end.toISOString().slice(0, 10), -end.getUTCDay());
  };

  it.each([lastSunday(3), lastSunday(10)])(
    'expires the manage link at the same local time seven days later across %s',
    async (transition) => {
      const visit = addDays(transition, -3);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(at(visit, 8)));
        const { manageToken } = await book(at(visit, 10, 15));
        const url = `/v1/public/appointments/${manageToken}`;
        const deadline = Date.parse(at(addDays(visit, 7), 10, 15));
        vi.setSystemTime(deadline - 1);
        await ctx.http().get(url).expect(200);
        vi.setSystemTime(deadline);
        await ctx.http().get(url).expect(404);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    [lastSunday(3), '03:30'],
    [lastSunday(10), '02:30'],
  ])('keeps ten real minutes to confirm a slot in the first hour after %s', async (date, time) => {
    await ctx.prisma.location.update({ where: { id: locationId }, data: { minLeadMinutes: 0 } });
    await ctx.prisma.workingHours.updateMany({
      where: { staffId: staffIds[0], weekday: 7 },
      data: { startMinute: 0 },
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(`${date}T00:59:00Z`));
      const start = `${date}T01:30:00.000Z`;
      const { body: slot } = await hold(start, staffIds[0]).expect(201);
      expect(slot).toMatchObject({ date, time, start, expiresAt: `${date}T01:09:00.000Z` });
      const sent = await sendCode(slot.holdId, slot.holdToken).expect(202);
      expect(sent.body.codeExpiresAt).toBe(slot.expiresAt);
      vi.setSystemTime(Date.parse(slot.expiresAt) - 1);
      const done = await confirm(slot.holdId, slot.holdToken, lastCode()).expect(200);
      expect(done.body.appointment).toMatchObject({ date, time, start, status: 'confirmed' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('public booking contact and slot boundaries (E033)', () => {
  it('keeps a pasted name on the client line of the salon notification', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken, { ...CLIENT, name: 'Anna\r\nKowalska' }).expect(202);
    await confirm(holdId, holdToken, lastCode()).expect(200);
    await outbox.drain();
    expect(ctx.mail.lastTo(owner.email)?.text).toContain('Anna Kowalska, +48600100200');
  });

  it('validates contact fields before sending and treats markup as plain text in salon mail', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    for (const invalid of [
      { name: 'A'.repeat(200) },
      { name: '   ' },
      { phone: '00 048 600 100 200' },
    ]) {
      const response = await sendCode(holdId, holdToken, { ...CLIENT, ...invalid }).expect(400);
      expectError(response.body, 'VALIDATION_ERROR');
      expect(response.body.error.details[0].path).toBe(Object.keys(invalid)[0]);
    }
    expect(ctx.mail.allTo(CLIENT.email)).toHaveLength(0);
    await sendCode(holdId, holdToken, {
      ...CLIENT,
      name: 'Anna <script>',
      phone: '00 48 600 100 200',
    }).expect(202);
    await confirm(holdId, holdToken, lastCode()).expect(200);
    await outbox.drain();
    expect(ctx.mail.lastTo(owner.email)?.outgoing.html).toContain('Anna &lt;script&gt;');
  });

  it('creates a clean card after erasure, leaving the old visit on its original card', async () => {
    const first = await book(at(day, 10));
    await ctx
      .http()
      .post(`/v1/public/appointments/${first.manageToken}/cancel`)
      .send({})
      .expect(200);
    const old = await ctx.prisma.customer.findFirstOrThrow({ where: { email: CLIENT.email } });
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${old.id}/anonymize`)
      .set(owner.auth)
      .send({ version: old.version })
      .expect(200);

    const { holdId, holdToken } = (await hold(at(day, 11)).expect(201)).body;
    await sendCode(holdId, holdToken, {
      ...CLIENT,
      email: CLIENT.email.toUpperCase(),
      name: 'Maria',
    }).expect(202);
    await confirm(holdId, holdToken, lastCode()).expect(200);
    const fresh = await ctx.prisma.customer.findFirstOrThrow({ where: { email: CLIENT.email } });
    expect(fresh.id).not.toBe(old.id);
    expect(fresh).toMatchObject({
      name: 'Maria',
      phone: '+48600100200',
      anonymizedAt: null,
      note: null,
      tags: [],
    });
    expect(
      await ctx.prisma.appointment.findMany({
        select: { id: true, customerId: true },
        orderBy: { startAt: 'asc' },
      }),
    ).toEqual([
      { id: first.holdId, customerId: old.id },
      { id: holdId, customerId: fresh.id },
    ]);
  });

  it.each(['email', 'sms'])(
    'returns the same %s code response for a known and an unknown phone',
    async (channel) => {
      await book(at(day, 10));
      const { holdId, holdToken, expiresAt } = (await hold(at(day, 11)).expect(201)).body;
      for (const phone of [CLIENT.phone, '+48600100201']) {
        const result = await ctx
          .http()
          .post(`/v1/public/holds/${holdId}/code`)
          .send({ ...CLIENT, holdToken, phone, email: 'new@example.com', codeChannel: channel })
          .expect(202);
        expect(result.body).toEqual({ channel, codeExpiresAt: expiresAt });
      }
    },
  );

  it('accepts just one of 30 simultaneous holds from different addresses', async () => {
    ctx.app.set('trust proxy', 'loopback');
    try {
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          hold(at(day, 10), staffIds[0]).set('X-Forwarded-For', `192.0.2.${i + 1}`),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      const conflicts = results.filter((r) => r.status === 409);
      expect(conflicts).toHaveLength(29);
      for (const response of conflicts) expectError(response.body, 'SLOT_TAKEN');
      expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(1);
    } finally {
      ctx.app.set('trust proxy', false);
    }
  }, 20_000);
});

// Queue competing HTTP requests in a known order, then let PostgreSQL release the writers.
async function raceOnVisit(id: string, requests: Test[], expireBeforeRelease = false) {
  const pending: Promise<Response>[] = [];
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${id}::uuid FOR UPDATE`;
    const waiting = async () => {
      const rows = await ctx.prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND query LIKE '%appointment%'`;
      return rows.length;
    };
    for (const request of requests) {
      pending.push(request.then((response) => response));
      await expect.poll(waiting, { timeout: 3000 }).toBe(pending.length);
    }
    if (expireBeforeRelease) {
      // Expire after the waiting transaction began, before it obtains the lock.
      await tx.$executeRaw`UPDATE appointment SET hold_expires_at = clock_timestamp()
        WHERE id = ${id}::uuid`;
    }
  });
  return Promise.all(pending);
}

const extend = (holdId: string, holdToken: string) =>
  ctx.http().post(`/v1/public/holds/${holdId}/extend`).send({ holdToken });
const endsIn = (id: string, seconds: number) =>
  ctx.prisma.$executeRaw`UPDATE appointment
    SET hold_expires_at = now() + make_interval(secs => ${seconds}) WHERE id = ${id}::uuid`;
const visitRow = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
const TEN_MINUTES = 10 * 60_000;

describe('"2 minutes left. Extend?"', () => {
  it('holds the time for 10 more minutes; the code sent earlier works until then', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10), staffIds[0]).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const code = lastCode();
    await confirm(holdId, holdToken, code === '000000' ? '111111' : '000000').expect(400);
    await endsIn(holdId, 100);
    await ctx.prisma.verificationCode.updateMany({
      data: { expiresAt: new Date(Date.now() + 100_000) },
    });
    const before = Date.now();
    const { body } = await extend(holdId, holdToken).expect(200);
    expect(body.extensionsLeft).toBe(9);
    expect(Date.parse(body.expiresAt)).toBeGreaterThanOrEqual(before + TEN_MINUTES);
    expect(Date.parse(body.expiresAt)).toBeLessThanOrEqual(Date.now() + TEN_MINUTES);
    expect((await visitRow(holdId)).holdExpiresAt!.toISOString()).toBe(body.expiresAt);
    // The same code, no attempts or sends given back.
    const saved = await ctx.prisma.verificationCode.findUniqueOrThrow({
      where: { appointmentId: holdId },
    });
    expect(saved).toMatchObject({ attempts: 1, sendCount: 1 });
    expect(saved.expiresAt.toISOString()).toBe(body.expiresAt);
    await confirm(holdId, holdToken, code).expect(200);
    expect(
      ctx.mail.sent.filter((m) => m.to === CLIENT.email && /\b\d{6}\b/.test(m.text)),
    ).toHaveLength(1);
  });

  it('a double tap extends once, also when both requests arrive together', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await endsIn(holdId, 100);
    const taps = await raceOnVisit(holdId, [extend(holdId, holdToken), extend(holdId, holdToken)]);
    expect(taps.map((r) => r.status)).toEqual([200, 200]);
    expect(taps[1]!.body).toEqual(taps[0]!.body);
    expect((await visitRow(holdId)).holdExtensions).toBe(1);
  });

  it('at most 10 times; then the hold keeps its end', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    for (let left = 9; left >= 0; left -= 1) {
      await endsIn(holdId, 100);
      expect((await extend(holdId, holdToken).expect(200)).body.extensionsLeft).toBe(left);
    }
    await endsIn(holdId, 100);
    const end = (await visitRow(holdId)).holdExpiresAt;
    expectError((await extend(holdId, holdToken).expect(409)).body, 'HOLD_NOT_EXTENDABLE');
    expect(await visitRow(holdId)).toMatchObject({ holdExpiresAt: end, holdExtensions: 10 });
  });

  it('the minimum notice of the salon does not matter, only a start in the past does', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { minLeadMinutes: 7 * 24 * 60 },
    });
    await endsIn(holdId, 100);
    await extend(holdId, holdToken).expect(200);
    await endsIn(holdId, 100);
    await ctx.prisma.appointment.update({
      where: { id: holdId },
      data: { startAt: new Date(Date.now() - 1000) },
    });
    expectError((await extend(holdId, holdToken).expect(409)).body, 'HOLD_NOT_EXTENDABLE');
    expect((await visitRow(holdId)).holdExtensions).toBe(1);
  });

  it('only with the token of the hold and only while it is held', async () => {
    const first = (await hold(at(day, 10)).expect(201)).body;
    const other = (await hold(at(day, 12)).expect(201)).body;
    await endsIn(first.holdId, 100);
    expect((await extend(first.holdId, other.holdToken)).status).toBe(404);
    await endsIn(first.holdId, -1);
    expectError((await extend(first.holdId, first.holdToken).expect(410)).body, 'HOLD_EXPIRED');
    await sendCode(other.holdId, other.holdToken).expect(202);
    await confirm(other.holdId, other.holdToken, lastCode()).expect(200);
    await extend(other.holdId, other.holdToken).expect(404);
  });

  it('a hold that ends while the request waits stays ended', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await endsIn(holdId, 100);
    const [late] = await raceOnVisit(holdId, [extend(holdId, holdToken)], true);
    expectError(late!.body, 'HOLD_EXPIRED');
    expect(await outbox.expireHolds()).toBe(1);
    expect(await visitRow(holdId)).toMatchObject({ status: 'expired', holdExtensions: 0 });
  });

  it('the job that ends holds leaves one extended while the job waited', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await endsIn(holdId, 1);
    const job = await ctx.prisma.$transaction(async (tx) => {
      // The extension is written but not committed yet; the old end passes meanwhile.
      await tx.$executeRaw`UPDATE appointment SET hold_expires_at = now() + interval '10 minutes'
        WHERE id = ${holdId}::uuid`;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const running = outbox.expireHolds();
      await expect
        .poll(
          async () =>
            (
              await ctx.prisma.$queryRaw<unknown[]>`SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                  AND query LIKE '%appointment%'`
            ).length,
          { timeout: 3000 },
        )
        .toBe(1);
      return { running };
    });
    expect(await job.running).toBe(0);
    expect((await visitRow(holdId)).status).toBe('held');
    await extend(holdId, holdToken).expect(200);
  });

  it('in a race with the confirmation the visit is booked once, whichever is first', async () => {
    for (const extendFirst of [true, false]) {
      const start = at(day, extendFirst ? 10 : 14);
      const { holdId, holdToken } = (await hold(start).expect(201)).body;
      await sendCode(holdId, holdToken).expect(202);
      await endsIn(holdId, 100);
      const requests = [extend(holdId, holdToken), confirm(holdId, holdToken, lastCode())];
      if (!extendFirst) requests.reverse();
      const results = await raceOnVisit(holdId, requests);
      if (!extendFirst) results.reverse();
      const [extended, confirmed] = results;
      expect(confirmed!.status).toBe(200);
      expect(extended!.status).toBe(extendFirst ? 200 : 410);
      expect(await visitRow(holdId)).toMatchObject({ status: 'confirmed', holdExpiresAt: null });
    }
  });

  const again = (start: string, releaseHoldToken: string, staffId?: string) =>
    ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, start, releaseHoldToken, ...(staffId ? { staffId } : {}) });

  it('the same time held anew counts as an extension and ends after 10', async () => {
    let held = (await hold(at(day, 10), staffIds[0]).expect(201)).body;
    // Overlapping starts of the same specialist are the same time.
    for (let count = 1; count <= 10; count += 1) {
      const start = at(day, 10, count % 2 ? 15 : 0);
      held = (await again(start, held.holdToken, staffIds[0]).expect(201)).body;
      expect((await visitRow(held.holdId)).holdExtensions).toBe(count);
    }
    const before = await visitRow(held.holdId);
    const refused = await again(at(day, 10), held.holdToken, staffIds[0]).expect(409);
    // The code is one that every version of the apps knows.
    expectError(refused.body, 'SLOT_TAKEN');
    expect(refused.body.error.details).toEqual([
      { path: 'releaseHoldToken', message: 'HOLD_NOT_EXTENDABLE' },
    ]);
    expect(await visitRow(held.holdId)).toEqual(before);
    await endsIn(held.holdId, 100);
    expectError(
      (await extend(held.holdId, held.holdToken).expect(409)).body,
      'HOLD_NOT_EXTENDABLE',
    );
    // The client still has the time and can book it.
    await sendCode(held.holdId, held.holdToken).expect(202);
    await confirm(held.holdId, held.holdToken, lastCode()).expect(200);
  });

  it('another time or another specialist starts from 0', async () => {
    const first = (await hold(at(day, 10), staffIds[0]).expect(201)).body;
    await ctx.prisma.appointment.update({
      where: { id: first.holdId },
      data: { holdExtensions: 10 },
    });
    const later = (await again(at(day, 14), first.holdToken, staffIds[0]).expect(201)).body;
    expect((await visitRow(later.holdId)).holdExtensions).toBe(0);
    await ctx.prisma.appointment.update({
      where: { id: later.holdId },
      data: { holdExtensions: 10 },
    });
    const other = (await again(at(day, 14), later.holdToken, staffIds[1]).expect(201)).body;
    expect((await visitRow(other.holdId)).holdExtensions).toBe(0);
    await ctx.prisma.appointment.update({
      where: { id: other.holdId },
      data: { holdExtensions: 10 },
    });
    // "Any specialist" at the same time: somebody else is free, so the client gets them.
    const any = (await again(at(day, 14), other.holdToken).expect(201)).body;
    expect(any.staffId).not.toBe(staffIds[1]);
  });

  it('has a request limit per address', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    for (let i = 0; i < 15; i += 1) await extend(holdId, holdToken).expect(200);
    await extend(holdId, holdToken).expect(429);
  });
});

describe('public booking races and isolation (C03)', () => {
  it('rejects a hold that expires while confirmation waits for the visit lock', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const [result] = await raceOnVisit(holdId, [confirm(holdId, holdToken, lastCode())], true);
    expect(result!.status).toBe(410);
    expectError(result!.body, 'HOLD_EXPIRED');
    expect(await ctx.prisma.customer.count()).toBe(0);
  });

  it('counts exactly five wrong guesses even when the requests arrive together', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const right = lastCode();
    const wrong = right === '000000' ? '111111' : '000000';
    const results = await Promise.all(
      Array.from({ length: 9 }, () => confirm(holdId, holdToken, wrong)),
    );
    const invalid = results.filter((r) => r.status === 400);
    expect(invalid).toHaveLength(5);
    expect(invalid.map((r) => r.body.error.details[0].message).sort()).toEqual(
      [0, 1, 2, 3, 4].map((n) => `${n} attempts left`),
    );
    expect(
      results.filter((r) => r.status === 429 && r.body.error.code === 'TOO_MANY_ATTEMPTS'),
    ).toHaveLength(4);
    expect(
      await ctx.prisma.verificationCode.findUniqueOrThrow({ where: { appointmentId: holdId } }),
    ).toMatchObject({ attempts: 5 });
    await confirm(holdId, holdToken, right).expect(429);
    await sendCode(holdId, holdToken).expect(202);
    await confirm(holdId, holdToken, lastCode()).expect(200);
  });

  it('sends only one remaining code when two resends compete', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    await sendCode(holdId, holdToken).expect(202);
    const results = await raceOnVisit(holdId, [
      sendCode(holdId, holdToken),
      sendCode(holdId, holdToken),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 429]);
    expectError(results.find((r) => r.status === 429)!.body, 'TOO_MANY_CODES');
    expect(ctx.mail.allTo(CLIENT.email)).toHaveLength(3);
    await confirm(holdId, holdToken, lastCode()).expect(200);
  });

  it('a code replaced during confirmation cannot book the previous contact', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const first = lastCode();
    const other = { ...CLIENT, email: 'corrected@example.com' };
    const [sent, checked] = await raceOnVisit(holdId, [
      sendCode(holdId, holdToken, other),
      confirm(holdId, holdToken, first),
    ]);
    expect(sent!.status).toBe(202);
    expect(checked!.status).toBe(400);
    expectError(checked!.body, 'INVALID_CODE');
    await confirm(holdId, holdToken, lastCode(other.email)).expect(200);
    expect(await ctx.prisma.customer.findMany({ select: { email: true } })).toEqual([
      { email: other.email },
    ]);
  });

  it('a rejected old contact cannot release the hold after a corrected email gets a code', async () => {
    await ctx.prisma.customer.create({
      data: {
        organizationId: orgId,
        name: CLIENT.name,
        phone: '+48600100200',
        email: CLIENT.email,
        guardRule: 'phone_only',
      },
    });
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const corrected = { ...CLIENT, email: 'corrected@example.com' };
    const [sent, rejected] = await raceOnVisit(holdId, [
      sendCode(holdId, holdToken, corrected),
      confirm(holdId, holdToken, lastCode()),
    ]);
    expect(sent!.status).toBe(202);
    expectError(rejected!.body, 'BOOKING_PHONE_ONLY');
    await confirm(holdId, holdToken, lastCode(corrected.email)).expect(200);
  });

  it('a pending resend cannot restore contacts or codes after confirmation', async () => {
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await sendCode(holdId, holdToken).expect(202);
    const [done, sent] = await raceOnVisit(holdId, [
      confirm(holdId, holdToken, lastCode()),
      sendCode(holdId, holdToken),
    ]);
    expect(done!.status).toBe(200);
    expect([404, 410]).toContain(sent!.status);
    expect(ctx.mail.allTo(CLIENT.email)).toHaveLength(1);
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({
        where: { id: holdId },
        include: { verificationCode: true },
      }),
    ).toMatchObject({ status: 'confirmed', holdContact: null, verificationCode: null });
  });

  it('a wish submitted during cancellation cannot overwrite the customer card', async () => {
    const { holdId, manageToken } = await book(at(day, 10));
    const url = `/v1/public/appointments/${manageToken}`;
    const [cancelled, edited] = await raceOnVisit(holdId, [
      ctx.http().post(`${url}/cancel`).send({}),
      ctx.http().put(`${url}/wishes`).send({ note: 'Too late' }),
    ]);
    expect(cancelled!.status).toBe(200);
    expect(edited!.status).toBe(409);
    expectError(edited!.body, 'TOO_LATE_TO_CHANGE');
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: holdId },
      include: { customer: true },
    });
    expect(visit).toMatchObject({
      status: 'cancelled',
      wishNote: null,
      customer: { wishNote: null },
    });
  });

  it('gives the last free specialist to one client and confirms the winning hold only once', async () => {
    const start = at(day, 10);
    await hold(start, staffIds[0]).expect(201);
    await hold(start, staffIds[1]).expect(201);
    const results = await Promise.all([hold(start), hold(start)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const { holdId, holdToken, staffId } = results.find((r) => r.status === 201)!.body;
    expect(staffId).toBe(staffIds[2]);
    await sendCode(holdId, holdToken).expect(202);
    const submit = () => confirm(holdId, holdToken, lastCode());
    const confirmations = await Promise.all([submit(), submit()]);
    expect(confirmations.filter((r) => r.status === 200)).toHaveLength(1);
    expect(confirmations.filter((r) => [404, 410].includes(r.status))).toHaveLength(1);
    expect(await ctx.prisma.appointmentAccessToken.count()).toBe(1);
    expect(await ctx.prisma.consentRecord.count()).toBe(1);
    expect(await ctx.prisma.appointmentEvent.count({ where: { type: 'confirmed' } })).toBe(1);
  });

  it('rejects a different hold token or a code issued for another hold', async () => {
    const a = (await hold(at(day, 10)).expect(201)).body;
    const b = (await hold(at(day, 11)).expect(201)).body;
    await sendCode(a.holdId, a.holdToken).expect(202);
    const first = lastCode();
    await sendCode(b.holdId, b.holdToken).expect(202);
    const second = lastCode();
    await confirm(b.holdId, a.holdToken, second).expect(404);
    // Two independently generated six-digit codes can coincide.
    if (first !== second)
      expectError((await confirm(b.holdId, b.holdToken, first).expect(400)).body, 'INVALID_CODE');
    expect(await ctx.prisma.customer.count()).toBe(0);
    await confirm(a.holdId, a.holdToken, first).expect(200);
    await confirm(b.holdId, b.holdToken, second).expect(200);
  });

  it('refuses expired links and enforces the exact deadline across the Warsaw spring change', async () => {
    const { holdId, manageToken } = await book(at(day, 10));
    const url = `/v1/public/appointments/${manageToken}`;
    const start = Date.parse('2030-03-31T03:30:00+02:00');
    const deadline = Date.parse('2030-03-31T00:30:00+01:00');
    await ctx.prisma.appointment.update({
      where: { id: holdId },
      data: timesFor(start, { durationMinutes: 45, bufferMinutes: 15 }),
    });
    await ctx.prisma.appointmentAccessToken.updateMany({
      where: { appointmentId: holdId },
      data: { expiresAt: new Date(start) },
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(deadline - 1);
    try {
      expect((await ctx.http().get(url).expect(200)).body).toMatchObject({
        time: '03:30',
        changeableUntil: new Date(deadline).toISOString(),
        canChange: true,
      });
      for (const [now, status] of [
        [deadline, 409],
        [start, 404],
      ] as const) {
        clock.mockReturnValue(now);
        await ctx.http().post(`${url}/cancel`).send({}).expect(status);
        await ctx
          .http()
          .post(`${url}/reschedule`)
          .send({ start: at('2030-04-01', 10) })
          .expect(status);
      }
    } finally {
      clock.mockRestore();
    }
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } })).toMatchObject(
      { status: 'confirmed', startAt: new Date(start) },
    );
  });

  it('rejects another salon’s service and staff without releasing the previous slot', async () => {
    const other = await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.com'), 'Other');
    const service = await ctx.prisma.service.create({
      data: {
        locationId: other.locationId,
        name: 'Trim',
        durationMinutes: 30,
        priceGrosze: 5000,
      },
    });
    const staff = await ctx.prisma.staffMember.create({
      data: { locationId: other.locationId, displayName: 'Jan' },
    });
    const { holdId, holdToken } = (await hold(at(day, 10)).expect(201)).body;
    await hold(at(day, 11), undefined, {
      serviceId: service.id,
      releaseHoldToken: holdToken,
    }).expect(404);
    await hold(at(day, 11), staff.id, { releaseHoldToken: holdToken }).expect(400);
    expect(await ctx.prisma.appointment.findMany({ select: { id: true, status: true } })).toEqual([
      { id: holdId, status: 'held' },
    ]);
  });
});

// ── Concurrency (spec: 20 simultaneous requests) ──────

describe('no double booking under concurrency', { timeout: 20_000 }, () => {
  beforeEach(() => {
    ctx.app.get(RateLimiterService).enabled = false;
  });

  it('20 simultaneous holds on one slot of one staff member → exactly 1 succeeds', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => hold(at(day, 10), staffIds[0])),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    for (const r of results.filter((x) => x.status === 409)) expectError(r.body, 'SLOT_TAKEN');
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(1);
  });

  it('20 simultaneous "any staff member" holds with 3 staff free → exactly 3, all different', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => hold(at(day, 10))));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(3);
    expect(new Set(ok.map((r) => r.body.staffId)).size).toBe(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(17);
  });

  it('two simultaneous moves to the same time → one succeeds, the other gets 409', async () => {
    const create = (hh: number) =>
      ctx
        .http()
        .post(`${base}/appointments`)
        .set(owner.auth)
        .send({
          serviceId,
          staffId: staffIds[0],
          start: at(day, hh),
          customer: { name: 'Jan', phone: '+48600000001' },
        })
        .expect(201);
    const a = await create(10);
    const b = await create(12);
    const move = (id: string) =>
      ctx
        .http()
        .post(`${base}/appointments/${id}/reschedule`)
        .set(owner.auth)
        .send({ version: 1, start: at(day, 15) });
    const results = await Promise.all([move(a.body.id), move(b.body.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('salon change email', () => {
  it.each(['start', 'end', 'staff', 'two edits'] as const)(
    'reports %s in one email',
    async (edit) => {
      const { holdId } = await book(at(day, 10));
      const visit = await ctx.prisma.appointment.update({
        where: { id: holdId },
        data: { clientConfirmedAt: new Date() },
      });
      const move = (version: number, start: string, extra: object = {}) =>
        ctx
          .http()
          .post(`${base}/appointments/${holdId}/reschedule`)
          .set(owner.auth)
          .send({ version, start, ...extra })
          .expect(200);
      const start = at(day, edit === 'start' || edit === 'two edits' ? 12 : 10);
      const res = await move(
        visit.version,
        start,
        edit === 'staff' ? { staffId: staffIds[1] } : edit === 'end' ? { durationMinutes: 60 } : {},
      );
      if (edit === 'two edits') await move(res.body.version, at(day, 14), { staffId: staffIds[1] });
      expect(await ctx.prisma.notificationOutbox.count({ where: { type: 'client_changed' } })).toBe(
        1,
      );
      await makeQueueDue();
      await outbox.drain();
      const mail = ctx.mail
        .allTo(CLIENT.email)
        .filter((m) => m.subject.includes('Twoja wizyta się zmieniła'));
      expect(mail).toHaveLength(1);
      const [before, after] = mail[0]!.text.split('→');
      expect(before).toMatch(/10:00.*10:45.*Kasia, Strzyżenie/);
      const expected = {
        start: /12:00.*12:45.*Kasia/,
        end: /10:00.*11:00.*Kasia/,
        staff: /10:00.*10:45.*Ola/,
        'two edits': /14:00.*14:45.*Ola/,
      };
      expect(after).toMatch(expected[edit]);
      expect(mail[0]!.actions?.map((a) => a.label)).toEqual(['Pasuje', 'Nie pasuje mi']);
      const confirmUrl = new URL(mail[0]!.actions![0]!.url);
      expect(confirmUrl.searchParams.get('start')).toBe(edit === 'two edits' ? at(day, 14) : start);
      expect(confirmUrl.pathname).toBe(new URL(mail[0]!.actions![1]!.url).pathname);
      expect(
        (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } }))
          .clientConfirmedAt,
      ).toBeNull();
      const token = confirmUrl.pathname.split('/').pop();
      await ctx
        .http()
        .post(`/v1/public/appointments/${token}/attendance`)
        .send({ start: confirmUrl.searchParams.get('start') })
        .expect(204);
      expect(
        (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } }))
          .clientConfirmedAt,
      ).toBeInstanceOf(Date);
    },
  );
  it.each(['cancelled', 'past', 'client move', 'undone'])(
    'skips a pending change after %s',
    async (reason) => {
      const { holdId, manageToken } = await book(at(day, 10));
      const { version } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } });
      const move = (version: number, hour: number) =>
        ctx
          .http()
          .post(`${base}/appointments/${holdId}/reschedule`)
          .set(owner.auth)
          .send({ version, start: at(day, hour) })
          .expect(200);
      const res = await move(version, 12);
      if (reason === 'cancelled')
        await ctx
          .http()
          .post(`${base}/appointments/${holdId}/cancel`)
          .set(owner.auth)
          .send({ version: res.body.version, reason: 'Odwołanie' })
          .expect(200);
      if (reason === 'undone') await move(res.body.version, 10);
      if (reason === 'client move')
        await ctx
          .http()
          .post(`/v1/public/appointments/${manageToken}/reschedule`)
          .send({ start: at(day, 14) })
          .expect(200);
      if (reason === 'past')
        await ctx.prisma.appointment.update({
          where: { id: holdId },
          data: timesFor(Date.now() - 86400_000, { durationMinutes: 45, bufferMinutes: 15 }),
        });
      await makeQueueDue();
      await outbox.drain();
      expect(
        (
          await ctx.prisma.notificationOutbox.findFirstOrThrow({
            where: { type: 'client_changed' },
          })
        ).status,
      ).toBe('skipped');
    },
  );
});

// ── Expiry ────────────────────────────────────────────

describe('expiry of holds and codes', () => {
  const expireHold = (id: string) =>
    ctx.prisma
      .$executeRaw`UPDATE appointment SET hold_expires_at = now() - interval '1 second' WHERE id = ${id}::uuid`;

  it('confirming after 10 minutes is refused and the slot is free again', async () => {
    const h = await hold(at(day, 10)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    await expireHold(h.body.holdId);
    expectError(
      (await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(410)).body,
      'HOLD_EXPIRED',
    );
    expect(await publicTimes()).toContain('10:00');
  });

  it('with the background job stopped, an expired hold does not block another client', async () => {
    const first = await hold(at(day, 10), staffIds[0]).expect(201);
    await expireHold(first.body.holdId);
    // No cleanup job runs in tests: the row is still "held" in the database.
    const second = await hold(at(day, 10), staffIds[0]).expect(201);
    expect(second.body.holdId).not.toBe(first.body.holdId);
    const old = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: first.body.holdId },
    });
    expect(old.status).toBe('expired');
  });

  it('a code sent near the end of the hold expires together with the hold', async () => {
    const h = await hold(at(day, 10)).expect(201);
    await ctx.prisma
      .$executeRaw`UPDATE appointment SET hold_expires_at = now() + interval '60 seconds' WHERE id = ${h.body.holdId}::uuid`;
    const res = await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    const holdRow = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: h.body.holdId },
    });
    expect(Date.parse(res.body.codeExpiresAt)).toBeLessThanOrEqual(
      holdRow.holdExpiresAt!.getTime(),
    );
  });

  it('an expired code is refused', async () => {
    const h = await hold(at(day, 10)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    await ctx.prisma.verificationCode.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expectError(
      (await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(410)).body,
      'CODE_EXPIRED',
    );
  });

  it('the cleanup job marks expired holds and later erases their contact details', async () => {
    const h = await hold(at(day, 10)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    await expireHold(h.body.holdId);
    expect(await outbox.expireHolds()).toBe(1);
    await ctx.prisma
      .$executeRaw`UPDATE appointment SET updated_at = now() - interval '25 hours' WHERE id = ${h.body.holdId}::uuid`;
    await outbox.expireHolds();
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: h.body.holdId } });
    expect(row).toMatchObject({ status: 'expired', holdContact: null });
  });

  it('too many holds from one address → 429', async () => {
    for (let i = 0; i < 5; i += 1) await hold(at(day, 10 + i)).expect(201);
    expectError((await hold(at(day, 16)).expect(429)).body, 'RATE_LIMITED');
  });

  it('changing one’s mind about the time is not a new hold for the limit (task 607)', async () => {
    // Two people share the address; one of them picks another time eight times over.
    let current = (await hold(at(day, 10)).expect(201)).body as { holdToken: string };
    for (let i = 1; i <= 8; i += 1) {
      current = (
        await hold(at(day, 10 + (i % 4)), undefined, {
          releaseHoldToken: current.holdToken,
        }).expect(201)
      ).body;
    }
    // Only the first one took a slot; the other person still books.
    await hold(at(day, 15)).expect(201);
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(2);
    // A token that releases nothing (already used) counts as a new hold.
    await hold(at(day, 16), undefined, { releaseHoldToken: 'A'.repeat(43) }).expect(201);
    await hold(at(day, 17)).expect(201);
    await hold(at(day, 12)).expect(201);
    expectError(
      (await hold(at(day, 13), undefined, { releaseHoldToken: 'B'.repeat(43) }).expect(429)).body,
      'RATE_LIMITED',
    );
  });
});

// ── Email queue ───────────────────────────────────────

describe('email queue (outbox)', () => {
  it('retries after provider errors and sends exactly once', async () => {
    await book(at(day, 10));
    ctx.mail.clear();
    ctx.mail.failNext(2);
    await outbox.drain();
    await makeQueueDue();
    await outbox.drain();
    await makeQueueDue();
    await outbox.drain();
    const confirmations = ctx.mail
      .allTo(CLIENT.email)
      .filter((m) => m.subject.includes('potwierdzona'));
    expect(confirmations).toHaveLength(1);
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_confirmation' },
    });
    expect(row.status).toBe('sent');
    expect(row.attempts).toBeGreaterThanOrEqual(2);
  });

  it('after a crash between sending and marking, the retry does not send a duplicate', async () => {
    await book(at(day, 10));
    ctx.mail.clear();
    await expect(
      outbox.drain({
        afterSend: () => {
          throw new SimulatedCrash('process died');
        },
      }),
    ).rejects.toThrow('process died');
    // The claimed row stays locked; once the lock runs out another worker takes it.
    await makeQueueDue();
    await outbox.drain();
    expect(
      ctx.mail.allTo(CLIENT.email).filter((m) => m.subject.includes('potwierdzona')),
    ).toHaveLength(1);
  });

  it('jobs survive a worker restart: they wait in PostgreSQL until processed', async () => {
    await book(at(day, 10));
    const pending = await ctx.prisma.notificationOutbox.count({ where: { status: 'pending' } });
    expect(pending).toBeGreaterThanOrEqual(3);
    // A "new" worker (same table, nothing kept in memory) processes them.
    await outbox.drain();
    expect(ctx.mail.lastTo('owner@example.com')).toBeDefined();
  });

  it('a rolled-back change leaves no email in the queue', async () => {
    const h = await hold(at(day, 10)).expect(201);
    await sendCode(h.body.holdId, h.body.holdToken).expect(202);
    await ctx.prisma
      .$executeRaw`UPDATE appointment SET hold_expires_at = now() - interval '1 second' WHERE id = ${h.body.holdId}::uuid`;
    await confirm(h.body.holdId, h.body.holdToken, lastCode()).expect(410);
    expect(await ctx.prisma.notificationOutbox.count()).toBe(0);
  });
});

// ── Client changes via the email link ─────────────────

describe('client manages the appointment via the link', () => {
  it('moves it to another free time: same appointment, old time freed, stale reminder skipped', async () => {
    const { holdId, manageToken } = await book(at(day, 10));
    const res = await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/reschedule`)
      .send({ start: at(day, 14) })
      .expect(200);
    expect(res.body).toMatchObject({ id: holdId, time: '14:00', staff: { displayName: 'Kasia' } });
    expect(await ctx.prisma.notificationOutbox.count({ where: { type: 'client_changed' } })).toBe(
      0,
    );
    expect(await publicTimes()).toContain('10:00');
    expect(await publicTimes()).not.toContain('14:00');

    await drainNow(ctx, 12);
    const reminders = await ctx.prisma.notificationOutbox.findMany({
      where: { type: 'client_reminder' },
      orderBy: { createdAt: 'asc' },
    });
    // The reminder for the old time is skipped; the one for the new time is sent.
    expect(reminders.map((r) => r.status)).toEqual(['skipped', 'sent']);
    const history = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    expect(history.body.history.map((e: { type: string }) => e.type)).toEqual([
      'confirmed',
      'rescheduled',
    ]);
  });

  it('a moved visit takes the service’s current buffer, so every offered time is bookable (task 602)', async () => {
    // Booked with the 15-minute buffer; afterwards the salon drops the buffer to 0.
    const { holdId, manageToken } = await book(at(day, 14));
    const service = await ctx
      .http()
      .get(`${base}/services/${serviceId}`)
      .set(owner.auth)
      .expect(200);
    await ctx
      .http()
      .patch(`${base}/services/${serviceId}`)
      .set(owner.auth)
      .send({ version: service.body.version, bufferMinutes: 0 })
      .expect(200);
    // Another client takes 10:45–11:30 with the same specialist.
    await book(at(day, 10, 45));
    // 10:00 is offered (45 min + 0 buffer fits before 10:45) — and the move must not be refused
    // because the visit still carried its old 15-minute buffer.
    expect(await publicTimes()).toContain('10:00');
    const res = await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/reschedule`)
      .send({ start: at(day, 10) })
      .expect(200);
    expect(res.body).toMatchObject({ id: holdId, time: '10:00', staff: { displayName: 'Kasia' } });
    const detail = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    expect(detail.body.bufferMinutes).toBe(0);
  });

  it('cancels; the slot is free and both sides are told', async () => {
    const { manageToken } = await book(at(day, 10));
    const res = await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/cancel`)
      .send({ reason: 'Choroba' })
      .expect(200);
    expect(res.body.status).toBe('cancelled');
    expect(await publicTimes()).toContain('10:00');
    await outbox.drain();
    expect(ctx.mail.lastTo('owner@example.com')?.subject).toContain('Klient odwołał');
  });

  it('cannot change it online after the salon’s deadline', async () => {
    const { manageToken } = await book(at(day, 10));
    // Move the visit to start in 1 hour (deadline is 2 hours).
    await ctx.prisma.appointment.updateMany({
      data: {
        startAt: new Date(Date.now() + 3600_000),
        endAt: new Date(Date.now() + 2 * 3600_000),
      },
    });
    expectError(
      (await ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}).expect(409))
        .body,
      'TOO_LATE_TO_CHANGE',
    );
  });

  it('an unknown link → 404', async () => {
    await ctx.http().get('/v1/public/appointments/not-a-real-token-123456789').expect(404);
  });
});

// ── Salon side ────────────────────────────────────────

describe('appointments in the salon', () => {
  const manual = (extra: Record<string, unknown> = {}, auth = owner.auth) =>
    ctx
      .http()
      .post(`${base}/appointments`)
      .set(auth)
      .send({
        serviceId,
        staffId: staffIds[0],
        start: at(day, 10),
        customer: { name: 'Jan Nowak', phone: '+48600000002' },
        ...extra,
      });

  it('books by phone; outside hours only with explicit permission; never over another booking', async () => {
    const created = await manual().expect(201);
    expect(created.body).toMatchObject({ status: 'confirmed', source: 'manual', time: '10:00' });

    expectError((await manual({ start: at(day, 20) }).expect(409)).body, 'OUTSIDE_WORKING_HOURS');
    await manual({ start: at(day, 20), allowOutsideHours: true }).expect(201);

    expectError((await manual({ start: at(day, 10, 30) }).expect(409)).body, 'SLOT_TAKEN');
    expectError(
      (await manual({ start: at(day, 10, 30), allowOutsideHours: true }).expect(409)).body,
      'SLOT_TAKEN',
    );
  });

  it('reuses the salon client by email without editing the card', async () => {
    const first = await manual({ customer: CLIENT }).expect(201);
    const where = { id: first.body.customer.id };
    const before = await ctx.prisma.customer.findUniqueOrThrow({ where });
    const next = await manual({
      start: at(day, 12),
      customer: { name: 'Typo', phone: '+48600000003', email: CLIENT.email.toUpperCase() },
    }).expect(201);
    expect(next.body.customer).toEqual(first.body.customer);
    expect(await ctx.prisma.customer.findUniqueOrThrow({ where })).toEqual(before);
  });

  it('concurrent bookings with the same new email share one unchanged client card', async () => {
    const [first, second] = await Promise.all([
      manual({ customer: CLIENT }).expect(201),
      manual({
        staffId: staffIds[1],
        start: at(day, 12),
        customer: { ...CLIENT, name: 'Ania', phone: '+48600000003' },
      }).expect(201),
    ]);
    expect(first.body.customer).toEqual(second.body.customer);
    expect(await ctx.prisma.customer.count({ where: { organizationId: orgId } })).toBe(1);
  });

  it('rejects a client selected before the owner erased their card', async () => {
    const clients = `/v1/organizations/${orgId}/customers`;
    const { body: card } = await ctx.http().post(clients).set(owner.auth).send(CLIENT).expect(201);
    await ctx
      .http()
      .post(`${clients}/${card.id}/anonymize`)
      .set(owner.auth)
      .send({ version: card.version })
      .expect(200);
    const refused = await manual({ customer: undefined, customerId: card.id }).expect(409);
    expectError(refused.body, 'CUSTOMER_ANONYMIZED');
    expect(await ctx.prisma.appointment.count({ where: { customerId: card.id } })).toBe(0);
  });

  it('two phones booking one slot save only the winning client', async () => {
    const responses = await Promise.all([
      manual({ allowOutsideHours: true }),
      manual({ allowOutsideHours: true, customer: CLIENT }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expectError(responses.find((r) => r.status === 409)!.body, 'SLOT_TAKEN');
    const winner = responses.find((r) => r.status === 201)!.body;
    expect(
      await ctx.prisma.customer.findMany({
        where: { organizationId: orgId },
        select: { id: true },
      }),
    ).toEqual([{ id: winner.customer.id }]);
  });

  it('a move racing a new booking keeps exactly one visit at the target time', async () => {
    const { body: original } = await manual().expect(201);
    const target = { start: at(day, 12), allowOutsideHours: true };
    const [move, book] = await Promise.all([
      ctx
        .http()
        .post(`${base}/appointments/${original.id}/reschedule`)
        .set(owner.auth)
        .send({ ...target, version: original.version }),
      manual({ ...target, customer: CLIENT }),
    ]);
    expect([
      [200, 409],
      [409, 201],
    ]).toContainEqual([move.status, book.status]);
    expectError((move.status === 409 ? move : book).body, 'SLOT_TAKEN');
    expect(
      await ctx.prisma.appointment.count({
        where: { staffId: staffIds[0], startAt: new Date(target.start) },
      }),
    ).toBe(1);
    const saved = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: original.id } });
    expect(saved.startAt.toISOString()).toBe(move.status === 200 ? target.start : original.start);
  });

  it('reverses payment and checkout tips on no-show and refuses a stale tip', async () => {
    const start = new Date(Math.floor(Date.now() / 300_000) * 300_000 - 3_600_000).toISOString();
    const { body: visit } = await manual({ start, alreadyHappened: true }).expect(201);
    const url = `${base}/appointments/${visit.id}`;
    const { body: paid } = await ctx
      .http()
      .post(url + '/payment')
      .set(owner.auth)
      .send({
        version: visit.version,
        paid: true,
        checkout: { method: 'cash', tipGrosze: 500, totalGrosze: 8500 },
      })
      .expect(200);
    expect(paid.paidAt).not.toBeNull();
    expect(paid.tipGrosze).toBe(500);
    const stale = await ctx
      .http()
      .put(url + '/tip')
      .set(owner.auth)
      .send({ version: visit.version, tipGrosze: 1000 })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');
    const missed = await ctx
      .http()
      .post(url + '/status')
      .set(owner.auth)
      .send({ version: paid.version, status: 'no_show' })
      .expect(200);
    expect(missed.body).toMatchObject({
      status: 'no_show',
      paidAt: null,
      paymentMethod: null,
      tipGrosze: 0,
    });
  });

  it('only cancels an automatically completed visit while unpaid', async () => {
    const { body: visit } = await manual().expect(201);
    expect(await ctx.app.get(AutoCompleteService).run(new Date(at(day, 13)))).toBe(1);
    const url = `${base}/appointments/${visit.id}`;
    const payment = (version: number, paid: boolean) =>
      ctx
        .http()
        .post(url + '/payment')
        .set(owner.auth)
        .send({ version, paid })
        .expect(200);
    const cancel = (version: number) =>
      ctx
        .http()
        .post(url + '/cancel')
        .set(owner.auth)
        .send({ version, reason: 'Correction' });
    const paid = await payment(visit.version + 1, true);
    expectError((await cancel(paid.body.version).expect(409)).body, 'VERSION_CONFLICT');
    const refunded = await payment(paid.body.version, false);
    expect((await cancel(refunded.body.version).expect(200)).body.status).toBe('cancelled');
  });

  it('rejects another salon’s location, staff, service, client and visit without writes', async () => {
    const otherOwner = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
    const otherBase = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
    const post = (path: string, data: object) =>
      ctx
        .http()
        .post(otherBase + path)
        .set(otherOwner.auth)
        .send(data)
        .expect(201);
    const service = await post('/services', {
      name: 'Cut',
      durationMinutes: 30,
      priceGrosze: 5000,
    });
    const staff = await post('/staff', { displayName: 'Anna', serviceIds: [service.body.id] });
    const { body: foreign } = await post('/appointments', {
      serviceId: service.body.id,
      staffId: staff.body.id,
      customer: CLIENT,
      start: at(day, 12),
      allowOutsideHours: true,
    });
    const { body: own } = await manual().expect(201);
    const snapshot = async () => ({
      visits: await ctx.prisma.appointment.findMany({
        orderBy: { id: 'asc' },
        include: { events: true },
      }),
      clients: await ctx.prisma.customer.findMany({ orderBy: { id: 'asc' } }),
    });
    const before = await snapshot();
    const start = at(day, 14);
    await manual({ start, staffId: staff.body.id }).expect(404);
    await manual({ start, serviceId: service.body.id }).expect(404);
    await manual({ start, customer: undefined, customerId: foreign.customer.id }).expect(404);
    await ctx
      .http()
      .post(`${base}/appointments/${own.id}/reschedule`)
      .set(owner.auth)
      .send({ version: own.version, start, staffId: staff.body.id })
      .expect(400);
    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations/${other.locationId}/appointments/${foreign.id}`)
      .set(owner.auth)
      .expect(404);
    const url = `${base}/appointments/${foreign.id}`;
    await ctx.http().get(url).set(owner.auth).expect(404);
    const { version } = foreign;
    for (const [action, input] of Object.entries({
      reschedule: { start },
      cancel: { reason: 'Change' },
      approve: {},
      status: { status: 'no_show' },
      payment: { paid: true },
    })) {
      await ctx
        .http()
        .post(`${url}/${action}`)
        .set(owner.auth)
        .send({ version, ...input })
        .expect(404);
    }
    await ctx
      .http()
      .put(url + '/tip')
      .set(owner.auth)
      .send({ version, tipGrosze: 500 })
      .expect(404);
    expect(await snapshot()).toEqual(before);
  });

  it('stale version → 409; status only after the start', async () => {
    const a = await manual().expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${a.body.id}/cancel`)
      .set(owner.auth)
      .send({ version: 1, reason: 'Klient prosił' })
      .expect(200);
    expectError(
      (
        await ctx
          .http()
          .post(`${base}/appointments/${a.body.id}/cancel`)
          .set(owner.auth)
          .send({ version: 1, reason: 'Again' })
          .expect(409)
      ).body,
      'VERSION_CONFLICT',
    );
    const b = await manual({ start: at(day, 12) }).expect(201);
    expectError(
      (
        await ctx
          .http()
          .post(`${base}/appointments/${b.body.id}/status`)
          .set(owner.auth)
          .send({ version: 1, status: 'no_show' })
          .expect(400)
      ).body,
      'NOT_STARTED',
    );
  });

  it("a staff member sees the team's appointments and manages only their own", async () => {
    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: staffIds[0] },
      data: { userId: kasia.userId },
    });
    const own = await manual().expect(201);
    const other = await manual({ staffId: staffIds[1] }).expect(201);

    const list = await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(kasia.auth)
      .expect(200);
    expect(list.body.map((a: { id: string }) => a.id).sort()).toEqual(
      [own.body.id, other.body.id].sort(),
    );
    const seen = await ctx
      .http()
      .get(`${base}/appointments/${other.body.id}`)
      .set(kasia.auth)
      .expect(200);
    expect(seen.body.customer).toMatchObject({ phone: null, email: null });
    await ctx
      .http()
      .post(`${base}/appointments/${other.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 1, reason: 'x' })
      .expect(403);
    await manual({ staffId: staffIds[1], start: at(day, 15) }, kasia.auth).expect(403);
    await manual({ start: at(day, 15) }, kasia.auth).expect(201);
  });

  it('client list and visit history for the owner', async () => {
    await book(at(day, 10));
    const list = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers`)
      .set(owner.auth)
      .expect(200);
    expect(list.body).toHaveLength(1);
    const detail = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers/${list.body[0].id}`)
      .set(owner.auth)
      .expect(200);
    expect(detail.body.visits).toHaveLength(1);
    expect(detail.body.marketingConsent).toBe(false);
  });
});

describe('times across daylight saving', () => {
  it('an appointment over the 25.10.2026 change lasts exactly its duration', () => {
    const start = zonedToInstant('2026-10-25', 2 * 60 + 30, TZ); // 02:30 CEST
    const t = timesFor(start, { durationMinutes: 90, bufferMinutes: 15 });
    expect(t.endAt.getTime() - t.startAt.getTime()).toBe(90 * 60_000);
    expect(t.blockedUntil.getTime() - t.endAt.getTime()).toBe(15 * 60_000);
  });
});
