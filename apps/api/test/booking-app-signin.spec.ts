import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/common/crypto';
import { registeredResponseSchema } from '../src/common/openapi';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { makeVisit } from './booking-fixture';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon, type MadeSalon } from './search-fixture';

/** Owner 02.01.2027: the app signs in at the end, by the code that finishes the booking. */
const TZ = 'Europe/Warsaw';
const ANNA = {
  name: 'Anna',
  phone: '+48 600 100 200',
  email: 'anna.end@example.com',
  locale: 'uk',
  acceptTerms: true,
};
type Hold = { holdId: string; holdToken: string; start: string; changeableUntil: string };

let ctx: TestContext;
let salon: MadeSalon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await makeSalon(ctx, {
    name: 'End',
    services: { Strzyżenie: { price: 14_000, minutes: 60 } },
    staff: [{ name: 'Nazar', does: { Strzyżenie: null } }],
  });
});

const startAt = (minute: number) =>
  new Date(zonedToInstant(addDays(localToday(Date.now(), TZ), 2), minute, TZ)).toISOString();

const hold = async (minute = 600): Promise<Hold> =>
  (
    await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({
        serviceId: salon.services.Strzyżenie,
        staffId: salon.staff.Nazar,
        start: startAt(minute),
        channel: 'app',
      })
      .expect(201)
  ).body;
const sendCode = (h: Hold, extra = {}) =>
  ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...ANNA, ...extra });
const confirm = (h: Hold, code: string, extra = {}, key?: string) => {
  const call = ctx.http().post(`/v1/public/holds/${h.holdId}/confirm`);
  if (key) void call.set('Idempotency-Key', key);
  return call.send({ holdToken: h.holdToken, code, signIn: true, clientType: 'mobile', ...extra });
};
const withCode = async (minute?: number) => {
  const h = await hold(minute);
  await sendCode(h).expect(202);
  return { h, code: lastCode(ANNA.email) };
};
const lastCode = (email: string) => ctx.mail.lastTo(email)!.text.match(/\b(\d{6})\b/)![1]!;
const sessions = () => ctx.prisma.clientSession.count();

describe('the code that finishes the booking signs the app in', () => {
  it('gives the same session as the ordinary sign-in of the app', async () => {
    const { h, code } = await withCode();
    expect(Date.parse(h.start) - Date.parse(h.changeableUntil)).toBe(120 * 60_000);
    const res = await ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/confirm`)
      .set('User-Agent', 'VIBNI/1 (iPhone)')
      .send({ holdToken: h.holdToken, code, signIn: true, clientType: 'mobile' })
      .expect(200);
    expect(registeredResponseSchema('BookingConfirmed').safeParse(res.body).error).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body).toMatchObject({
      signedIn: true,
      accountCreated: true,
      session: { person: { email: ANNA.email, locale: 'uk' } },
    });
    const { token, expiresAt } = res.body.session;
    const saved = await ctx.prisma.clientSession.findFirstOrThrow();
    expect(saved).toMatchObject({
      clientType: 'mobile',
      tokenHash: hashToken(token),
      userAgent: 'VIBNI/1 (iPhone)',
      expiresAt: new Date(expiresAt),
    });
    // The app is signed in, sees the visit, and the visit earns as one booked in the app.
    const mine = await ctx
      .http()
      .get('/v1/client/appointments')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(mine.body.items.map((a: { id: string }) => a.id)).toEqual([h.holdId]);
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: h.holdId } });
    expect(visit.bookedInApp).toBe(true);
  });

  it('a repeated request gets the booking, not the session, and no second session', async () => {
    const { h, code } = await withCode();
    const key = randomUUID();
    const first = await confirm(h, code, {}, key).expect(200);
    const again = await confirm(h, code, {}, key).expect(200);
    const { session, ...booking } = first.body;
    expect(session.token).toBeTruthy();
    expect(again.body).toEqual(booking);
    expect(await sessions()).toBe(1);
    // Nothing that is stored holds the token.
    const stored = JSON.stringify(await ctx.prisma.idempotencyKey.findMany());
    expect(stored).toContain(booking.manageToken);
    expect(stored).not.toContain(session.token);
    expect(stored).not.toContain('"session"');
    // The same key with another code or hold token is not a repeat.
    await confirm(h, '000000', {}, key).expect(422);
  });

  it('two confirmations at once: one booking, one session', async () => {
    ctx.app.get(RateLimiterService).enabled = false;
    for (const [i, keys] of [
      [undefined, undefined],
      ['same-key-0001', 'same-key-0001'],
      ['one-key-0001', 'two-key-0001'],
    ].entries()) {
      await ctx.prisma.clientSession.deleteMany();
      const { h, code } = await withCode(600 + i * 120);
      const answers = await Promise.all(keys.map((key) => confirm(h, code, {}, key)));
      expect(answers.filter((a) => a.body.session)).toHaveLength(1);
      expect(answers.map((a) => a.status).filter((s) => s === 200).length).toBeGreaterThan(0);
      for (const a of answers) expect([200, 400, 404, 409, 410]).toContain(a.status);
      expect(await sessions()).toBe(1);
      expect(
        await ctx.prisma.appointment.count({ where: { id: h.holdId, status: 'confirmed' } }),
      ).toBe(1);
    }
  });

  it('only the hold token gives nothing: no code, a wrong code, too many, a used hold', async () => {
    const h = await hold();
    await confirm(h, '123456').expect(400);
    await sendCode(h).expect(202);
    const code = lastCode(ANNA.email);
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) {
      const res = await confirm(h, wrong).expect(400);
      expect(res.body.error.code).toBe('INVALID_CODE');
      expect(JSON.stringify(res.body)).not.toContain(ANNA.email);
    }
    // The right code does not help any more either.
    await confirm(h, code).expect(429);
    expect(await sessions()).toBe(0);
    expect(await ctx.prisma.person.count()).toBe(0);

    await sendCode(h).expect(202);
    await confirm(h, lastCode(ANNA.email)).expect(200);
    await confirm(h, lastCode(ANNA.email)).expect(404);
    expect(await sessions()).toBe(1);
  });

  it('somebody who puts their own address into the hold signs in as themselves', async () => {
    const { h, code } = await withCode();
    await sendCode(h, { email: 'mallory@example.com' }).expect(202);
    await confirm(h, code).expect(400);
    const res = await confirm(h, lastCode('mallory@example.com')).expect(200);
    expect(res.body.session.person.email).toBe('mallory@example.com');
    expect(await ctx.prisma.person.count({ where: { email: ANNA.email } })).toBe(0);
  });

  it('a code by SMS, a client the salon stops and an ended hold bring no session', async () => {
    const bySms = await hold(600);
    await sendCode(bySms, { codeChannel: 'sms' }).expect(202);
    const sms = JSON.stringify(ctx.sms).match(/\b(\d{6})\b/)![1]!;
    const booked = await confirm(bySms, sms).expect(200);
    expect(booked.body).toMatchObject({ signedIn: false, accountCreated: false });
    expect(booked.body.session).toBeUndefined();
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: bySms.holdId } });
    expect(visit.bookedInApp).toBe(false);

    const ended = await withCode(720);
    await ctx.prisma.appointment.update({
      where: { id: ended.h.holdId },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await confirm(ended.h, ended.code).expect(410);

    await ctx.prisma.customer.deleteMany();
    await ctx.prisma.cancellationGuard.create({
      data: { locationId: salon.locationId, enabled: true, action: 'phone_only', maxNoShows: 1 },
    });
    await makeVisit(ctx, salon, {
      service: 'Strzyżenie',
      staff: 'Nazar',
      start: Date.now() - 5 * 86_400_000,
      status: 'no_show',
      email: ANNA.email,
    });
    const stopped = await withCode(840);
    const res = await confirm(stopped.h, stopped.code).expect(403);
    expect(res.body.error.code).toBe('BOOKING_PHONE_ONLY');
    expect(await sessions()).toBe(0);
  });

  it('the website stays as it was: a cookie and no token in the answer', async () => {
    const { h, code } = await withCode();
    const res = await confirm(h, code, { clientType: undefined }).expect(200);
    expect(res.body.session).toBeUndefined();
    expect(res.headers['set-cookie']![0]).toContain('HttpOnly');
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: h.holdId } });
    expect(visit.bookedInApp).toBe(false);
    const without = await withCode(720);
    const plain = await confirm(without.h, without.code, { signIn: false }).expect(200);
    expect(plain.body.signedIn).toBe(false);
    expect(plain.body.session).toBeUndefined();
  });
});
