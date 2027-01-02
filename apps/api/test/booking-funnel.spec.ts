import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BookingFunnelService, MAX_WAITING } from '../src/booking/booking-funnel.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { makeVisit } from './booking-fixture';
import {
  createTestApp,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { makeSalon, type MadeSalon } from './search-fixture';

/** Owner 02.01.2027: where clients leave the booking — numbers only. */
const TZ = 'Europe/Warsaw';
const ANNA = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.funnel@example.com',
  locale: 'pl',
  acceptTerms: true,
};
const DAY = 86_400_000;

let ctx: TestContext;
let funnel: BookingFunnelService;
let admin: SignedInUser;
let salon: MadeSalon;

beforeAll(async () => {
  ctx = await createTestApp();
  funnel = ctx.app.get(BookingFunnelService);
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await funnel.settled();
  await resetState(ctx);
  ctx.app.get(RateLimiterService).enabled = false;
  admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  salon = await salonCalled('Funnel');
});

const salonCalled = (name: string, extra = {}) =>
  makeSalon(ctx, {
    name,
    services: { Strzyżenie: { price: 14_000, minutes: 60 } },
    staff: [{ name: 'Nazar', does: { Strzyżenie: null } }],
    ...extra,
  });
const today = () => localToday(Date.now(), TZ);
const startAt = (minute: number) =>
  new Date(zonedToInstant(addDays(today(), 2), minute, TZ)).toISOString();
const see = (attemptId: string, step: string, extra = {}, slug = salon.slug) =>
  ctx
    .http()
    .post(`/v1/public/locations/${slug}/booking-events`)
    .send({ attemptId, step, source: 'web', ...extra });
const hold = (minute: number, extra = {}) =>
  ctx
    .http()
    .post(`/v1/public/locations/${salon.slug}/holds`)
    .send({
      serviceId: salon.services.Strzyżenie,
      staffId: salon.staff.Nazar,
      start: startAt(minute),
      ...extra,
    });
const lastCode = (email: string) => ctx.mail.lastTo(email)!.text.match(/\b(\d{6})\b/)![1]!;
const sendCode = (h: { holdId: string; holdToken: string }, extra = {}) =>
  ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...ANNA, ...extra })
    .expect(202);
const confirm = (h: { holdId: string; holdToken: string }, extra = {}) =>
  ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/confirm`)
    .send({ holdToken: h.holdToken, code: lastCode(ANNA.email), ...extra });

type Item = Record<string, number | null> & {
  salon: { slug: string } | null;
  day: string | null;
  source: string;
  audience: string;
};
async function report(query = ''): Promise<Item[]> {
  await funnel.settled();
  const res = await ctx
    .http()
    .get(`/v1/admin/booking-funnel?from=${addDays(today(), -1)}&to=${addDays(today(), 1)}${query}`)
    .set(admin.auth)
    .expect(200);
  expect(registeredResponseSchema('BookingFunnel').safeParse(res.body).error).toBeUndefined();
  return res.body.items;
}
const ZERO = {
  salonOpened: 0,
  started: 0,
  timesShown: 0,
  noTimes: 0,
  timeChosen: 0,
  detailsOpened: 0,
  codeSent: 0,
  codeRight: 0,
  booked: 0,
  came: 0,
  timeLost: 0,
  holdExpired: 0,
};
/** As if so much time had passed for every attempt. */
const pass = (ms: number) =>
  ctx.prisma.$executeRaw`UPDATE booking_attempt SET
    created_at = created_at - make_interval(secs => ${ms / 1000}::float8),
    updated_at = updated_at - make_interval(secs => ${ms / 1000}::float8)`;

describe('the booking funnel', () => {
  it('counts every step of one attempt once, from the page to the booking', async () => {
    const attemptId = randomUUID();
    for (const step of ['salon_opened', 'salon_opened', 'started', 'no_times', 'times_shown'])
      await see(attemptId, step, { source: 'app' }).expect(204);
    const h = (await hold(600, { attemptId, channel: 'app' }).expect(201)).body;
    await see(attemptId, 'details_opened', { source: 'app' }).expect(204);
    await sendCode(h);
    await sendCode(h);
    await confirm(h, { code: '000000' === lastCode(ANNA.email) ? '000001' : '000000' }).expect(400);
    await funnel.settled();
    await pass(90_000);
    await confirm(h).expect(200);
    const all = {
      ...ZERO,
      salonOpened: 1,
      started: 1,
      timesShown: 1,
      noTimes: 1,
      timeChosen: 1,
      detailsOpened: 1,
      codeSent: 1,
      codeRight: 1,
      booked: 1,
    };
    const items = await report();
    expect(items).toMatchObject([
      { source: 'app', audience: 'new', salon: null, day: null, ...all },
    ]);
    expect(items[0]!.averageBookingSeconds).toBeGreaterThanOrEqual(90);
    expect(items[0]!.averageBookingSeconds).toBeLessThan(150);

    // The attempt no longer points at the visit; later it is gone, and the numbers stay.
    expect(await ctx.prisma.bookingAttempt.findMany()).toMatchObject([
      { id: attemptId, holdId: null },
    ]);
    await pass(4 * 3_600_000);
    await Promise.all([funnel.close(), funnel.close(), funnel.close()]);
    await funnel.close();
    expect(await ctx.prisma.bookingAttempt.count()).toBe(0);
    expect(await report()).toMatchObject([all]);

    // The next one is added to the same row.
    const second = (await hold(720, { channel: 'app' }).expect(201)).body;
    await sendCode(second);
    await confirm(second).expect(200);
    await funnel.settled();
    await pass(4 * 3_600_000);
    await funnel.close();
    expect(await ctx.prisma.bookingFunnelDay.count()).toBe(1);
    expect(await report()).toMatchObject([{ booked: 2, started: 2, salonOpened: 1 }]);
  });

  it('keeps no name, address, device or visit', async () => {
    const attemptId = randomUUID();
    const h = (await hold(600, { attemptId }).expect(201)).body;
    await sendCode(h);
    await confirm(h).expect(200);
    await funnel.settled();
    const columns = await ctx.prisma.$queryRaw<{ t: string; c: string }[]>`
      SELECT table_name AS t, column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN ('booking_attempt', 'booking_funnel_day')`;
    expect(
      columns
        .filter((x) => x.t === 'booking_attempt')
        .map((x) => x.c)
        .sort(),
    ).toEqual(
      'created_at day hold_expired hold_id id location_id returning seconds source steps time_lost updated_at'.split(
        ' ',
      ),
    );
    const stored = JSON.stringify(await ctx.prisma.bookingAttempt.findMany());
    for (const secret of [ANNA.email, 'Anna', '600', h.holdId, h.holdToken, '127.0.0.1'])
      expect(stored).not.toContain(secret);
    // An attempt lives a day at most, whatever goes on with it.
    await ctx.prisma
      .$executeRaw`UPDATE booking_attempt SET created_at = now() - interval '25 hours'`;
    await funnel.close();
    expect(await ctx.prisma.bookingAttempt.count()).toBe(0);
  });

  it('two people, one time: one holds it, the other lost it', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const answers = await Promise.all([hold(600, { attemptId: a }), hold(600, { attemptId: b })]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await report()).toMatchObject([
      { audience: 'unknown', started: 2, timeChosen: 2, timeLost: 1, booked: 0 },
    ]);
    // Trying again loses it again, still one attempt.
    await hold(600, { attemptId: answers[0]!.status === 409 ? a : b }).expect(409);
    expect(await report()).toMatchObject([{ timeChosen: 2, timeLost: 2 }]);
  });

  it('a hold that ran out is counted once; given back, changed or booked ones are not', async () => {
    const ended = (await hold(600).expect(201)).body;
    const givenBack = (await hold(660, { attemptId: randomUUID() }).expect(201)).body;
    await ctx
      .http()
      .post(`/v1/public/holds/${givenBack.holdId}/release`)
      .send({ holdToken: givenBack.holdToken })
      .expect(204);
    const first = (await hold(720).expect(201)).body;
    // An older app sends no attempt: the hold it replaces says which one it is.
    const moved = (await hold(780, { releaseHoldToken: first.holdToken }).expect(201)).body;
    await hold(600, { releaseHoldToken: moved.holdToken }).expect(409);
    await sendCode(moved);
    await confirm(moved).expect(200);
    await funnel.settled();
    expect(await ctx.prisma.bookingAttempt.count()).toBe(3);
    await ctx.prisma
      .$executeRaw`UPDATE appointment SET hold_expires_at = now() - interval '1 minute'
      WHERE hold_expires_at IS NOT NULL`;
    // `givenBack` and `first` were let go long before their end; nothing points at them any more.
    await Promise.all([funnel.close(), funnel.close()]);
    await funnel.close();
    const items = await report();
    const sum = (key: string) => items.reduce((n, i) => n + (i[key] as number), 0);
    expect(sum('holdExpired')).toBe(1);
    expect(sum('timeLost')).toBe(1);
    expect(sum('timeChosen')).toBe(3);
    expect(sum('booked')).toBe(1);
    expect(ended.holdId).toBeTruthy();
  });

  it('tells returning clients from new ones, by the salon’s visits that took place', async () => {
    await makeVisit(ctx, salon, {
      service: 'Strzyżenie',
      staff: 'Nazar',
      start: Date.now() - 30 * DAY,
      status: 'completed',
      email: ANNA.email,
      createdAt: new Date(Date.now() - 31 * DAY),
    });
    const attemptId = randomUUID();
    await see(attemptId, 'started', { returning: false }).expect(204);
    const h = (await hold(600, { attemptId }).expect(201)).body;
    await sendCode(h);
    await confirm(h).expect(200);
    await see(randomUUID(), 'started', { returning: true }).expect(204);
    await see(randomUUID(), 'started').expect(204);
    expect(
      (await report()).map(({ audience, started, booked }) => [audience, started, booked]),
    ).toEqual([
      ['returning', 2, 1],
      ['unknown', 1, 0],
    ]);
  });

  it('a signed-in client books without a code', async () => {
    await ctx.http().post('/v1/client/auth/code').send({ email: ANNA.email }).expect(202);
    const { token } = (
      await ctx
        .http()
        .post('/v1/client/auth/verify')
        .send({ email: ANNA.email, code: lastCode(ANNA.email), clientType: 'mobile' })
        .expect(200)
    ).body;
    const h = (await hold(600, { channel: 'app' }).expect(201)).body;
    await ctx
      .http()
      .post(`/v1/client/holds/${h.holdId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ holdToken: h.holdToken, ...ANNA, email: undefined })
      .expect(200);
    expect(await report()).toMatchObject([
      { source: 'app', audience: 'new', codeSent: 0, codeRight: 0, booked: 1 },
    ]);
  });

  it('"came" is read from the visits; offers of the waiting list and the salon’s own do not count', async () => {
    const visit = { service: 'Strzyżenie', staff: 'Nazar', status: 'completed' as const };
    const online = (hours: number, extra = {}) =>
      makeVisit(ctx, salon, {
        ...visit,
        start: Date.now() - hours * 3_600_000,
        createdAt: new Date(Date.now() - (hours + 1) * 3_600_000),
        ...extra,
      });
    await online(2, { email: ANNA.email, channel: 'app' });
    await online(4, { status: 'no_show' });
    await online(6, { source: 'manual' });
    await online(8, { createdAt: new Date(Date.now() - 20 * DAY) });
    const offered = await online(10);
    await ctx.prisma.waitlistEntry.create({
      data: {
        locationId: salon.locationId,
        serviceId: salon.services.Strzyżenie!,
        date: new Date(),
        name: 'x',
        email: 'x@example.com',
        tokenHash: randomUUID(),
        offerAppointmentId: offered.id,
      },
    });
    expect(await report()).toMatchObject([{ ...ZERO, source: 'app', audience: 'new', came: 1 }]);
  });

  it('a salon and a day apart; the day is the salon’s own', async () => {
    const other = await salonCalled('Other', { timezone: 'Pacific/Kiritimati' });
    await see(randomUUID(), 'salon_opened').expect(204);
    await see(randomUUID(), 'salon_opened', {}, other.slug.toUpperCase()).expect(204);
    await see(randomUUID(), 'started', {}, other.slug).expect(204);
    const bySalon = await report('&by=salon');
    expect(bySalon.map((i) => [i.salon!.slug, i.salonOpened, i.started])).toEqual([
      [other.slug, 1, 1],
      [salon.slug, 1, 0],
    ]);
    const byDay = await report(`&by=day&salon=${other.slug}`);
    expect(byDay.map((i) => [i.day, i.salonOpened])).toEqual([
      [localToday(Date.now(), 'Pacific/Kiritimati'), 1],
    ]);
  });

  it('takes only the listed steps and nothing else', async () => {
    const id = randomUUID();
    for (const step of ['booked', 'code_right', 'time_chosen', 'came', ''])
      await see(id, step).expect(400);
    await see('anna@example.com', 'started').expect(400);
    await see(id, 'started', { email: ANNA.email }).expect(400);
    await see(id, 'started', { source: 'iphone-of-anna' }).expect(400);
    await funnel.settled();
    expect(await ctx.prisma.bookingAttempt.count()).toBe(0);

    // A salon that is not there, or takes no bookings, answers the same and counts nothing.
    await see(id, 'started', {}, 'no-such-salon').expect(204);
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { onlineBookingEnabled: false },
    });
    await see(id, 'started').expect(204);
    await funnel.settled();
    expect(await ctx.prisma.bookingAttempt.count()).toBe(0);

    // One attempt belongs to one salon.
    const other = await salonCalled('Other');
    await see(id, 'started', {}, other.slug).expect(204);
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { onlineBookingEnabled: true },
    });
    await see(id, 'salon_opened').expect(204);
    await funnel.settled();
    expect(await ctx.prisma.bookingAttempt.findMany()).toMatchObject([
      { locationId: other.locationId, steps: 2 },
    ]);
  });

  it('is limited per address, and only the platform’s administrator reads it', async () => {
    const limiter = ctx.app.get(RateLimiterService);
    limiter.reset();
    limiter.enabled = true;
    const statuses = [];
    for (let i = 0; i < 121; i++) statuses.push((await see(randomUUID(), 'started')).status);
    expect(statuses.filter((s) => s === 204)).toHaveLength(120);
    expect(statuses.at(-1)).toBe(429);
    const url = `/v1/admin/booking-funnel?from=${today()}&to=${today()}`;
    const owner = await signUp(ctx, 'owner@example.com');
    await ctx.http().get(url).expect(401);
    await ctx.http().get(url).set(owner.auth).expect(404);
    await ctx.http().get(url).set(admin.auth).expect(200);
    await ctx
      .http()
      .get(`/v1/admin/booking-funnel?from=2026-01-01&to=2027-01-02`)
      .set(admin.auth)
      .expect(400);
  });

  it('a broken or blocked funnel never disturbs a booking', async () => {
    await ctx.prisma.$executeRaw`ALTER TABLE booking_attempt RENAME TO booking_attempt_away`;
    try {
      const h = (await hold(600, { attemptId: randomUUID() }).expect(201)).body;
      await sendCode(h);
      await confirm(h).expect(200);
      await see(randomUUID(), 'started').expect(204);
      await funnel.settled();
    } finally {
      await ctx.prisma.$executeRaw`ALTER TABLE booking_attempt_away RENAME TO booking_attempt`;
    }
    // Somebody holds the whole table: bookings go on, the steps are written afterwards.
    let free!: () => void;
    const released = new Promise<void>((resolve) => (free = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const blocker = ctx.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`LOCK TABLE booking_attempt IN ACCESS EXCLUSIVE MODE`;
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await isLocked;
    const h = (await hold(720, { attemptId: randomUUID() }).expect(201)).body;
    await sendCode(h);
    await confirm(h).expect(200);
    for (let i = 0; i < MAX_WAITING + 10; i++)
      funnel.seen(salon.slug, { attemptId: randomUUID(), step: 'started', source: 'web' });
    free();
    await blocker;
    const items = await report();
    expect(items.find((i) => i.audience === 'new')).toMatchObject({ booked: 1, codeRight: 1 });
    expect(items.find((i) => i.audience === 'unknown')).toMatchObject({ booked: 0 });
    expect(await ctx.prisma.bookingAttempt.count()).toBeLessThanOrEqual(MAX_WAITING + 1);
  }, 30_000);
});
