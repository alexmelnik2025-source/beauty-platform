import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { earnsLoyalty } from '../src/loyalty/loyalty-ledger';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner's rule (30.11.2026): loyalty stamps and points are earned only for a visit booked in the
 * client app by a signed-in client — confirmed at `POST /v1/client/holds/:id/confirm` with a
 * client app session (clientType "mobile", Bearer token). The server records it on the visit
 * (`bookedInApp`); nothing the anonymous client sends (such as the hold's channel "app") counts.
 * The booking page — by a link, a QR code, the salon's own site, with the email code or signed in
 * to the website — or a visit written down by the salon earns nothing.
 */

const TZ = 'Europe/Warsaw';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let base: string;
let slug: string;
let serviceId: string;
let staffId: string;
let day: string;
let hour = 9;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  ctx.app.get(RateLimiterService).enabled = false;
  hour = 9;
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  ({ orgId, slug } = org);
  base = `/v1/organizations/${orgId}/locations/${org.locationId}`;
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
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  const current = await ctx
    .http()
    .get(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .expect(200);
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({
      enabled: true,
      mode: 'points',
      stampsPerVisit: 1,
      pointsPerUnit: 10,
      spendUnitGrosze: 10_000,
      minSpendGrosze: 0,
      pointsValidityDays: 365,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
      version: current.body.version,
    })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

const holdAt = async (extra: Record<string, unknown>) =>
  (
    await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({
        serviceId,
        staffId,
        start: new Date(zonedToInstant(day, hour++ * 60, TZ)).toISOString(),
        ...extra,
      })
      .expect(201)
  ).body as { holdId: string; holdToken: string };

/** Books online with a code from the email, sending `extra` (the channel) with the hold. */
async function bookWithCode(extra: Record<string, unknown>): Promise<string> {
  const h = await holdAt(extra);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...CLIENT })
    .expect(202);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/confirm`)
    .send({ holdToken: h.holdToken, code: lastCode(CLIENT.email) })
    .expect(200);
  return h.holdId;
}

/** Signs in to "Moje wizyty": the website (cookie) or the client app (Bearer token). */
async function signIn(clientType: 'web' | 'mobile'): Promise<Record<string, string>> {
  await ctx
    .http()
    .post('/v1/client/auth/code')
    .send({ email: CLIENT.email, locale: 'pl' })
    .expect(202);
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: CLIENT.email, code: lastCode(CLIENT.email), clientType })
    .expect(200);
  if (clientType === 'mobile') return { Authorization: `Bearer ${session.body.token}` };
  // clientType "web": the session is an httpOnly cookie, as in the browser.
  const cookie = ([] as string[]).concat(session.headers['set-cookie'] ?? []);
  expect(cookie.length).toBeGreaterThan(0);
  return { Cookie: cookie.map((c) => c.split(';')[0]).join('; ') };
}

/** Books online signed in as the client (no code), sending `extra` (the channel) with the hold. */
async function bookSignedIn(
  auth: Record<string, string>,
  extra: Record<string, unknown>,
): Promise<string> {
  const h = await holdAt(extra);
  await ctx
    .http()
    .post(`/v1/client/holds/${h.holdId}/confirm`)
    .set(auth)
    .send({
      holdToken: h.holdToken,
      name: CLIENT.name,
      phone: CLIENT.phone,
      locale: 'pl',
      acceptTerms: true,
    })
    .expect(200);
  return h.holdId;
}

/** Marks the visit "came" and "paid"; returns what it earned. */
async function cameAndPaid(id: string): Promise<number> {
  const past = new Date(Date.now() - (30 - hour) * 60 * 60_000);
  await ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: past,
      endAt: new Date(past.getTime() + 30 * 60_000),
      blockedUntil: new Date(past.getTime() + 30 * 60_000),
    },
  });
  const visit = await ctx.http().get(`${base}/appointments/${id}`).set(owner.auth).expect(200);
  const came = await ctx
    .http()
    .post(`${base}/appointments/${id}/status`)
    .set(owner.auth)
    .send({ version: visit.body.version, status: 'completed' })
    .expect(200);
  const paid = await ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(owner.auth)
    .send({ version: came.body.version, paid: true })
    .expect(200);
  const event = paid.body.history.findLast((h: { type: string }) => h.type === 'paid');
  return event.data.loyaltyEarned as number;
}

const earned = async () =>
  (
    await ctx.prisma.loyaltyTransaction.aggregate({
      where: { type: 'earn' },
      _sum: { points: true },
    })
  )._sum.points ?? 0;

describe('loyalty only for visits booked in the client app (owner 30.11.2026)', () => {
  it('only a visit the server marked as booked in the app earns', () => {
    expect(earnsLoyalty({ bookedInApp: true })).toBe(true);
    expect(earnsLoyalty({ bookedInApp: false })).toBe(false);
    expect(earnsLoyalty(null)).toBe(false);
    expect(earnsLoyalty(undefined)).toBe(false);
  });

  it('the salon page says whether the program is on (for the app line on the booking page)', async () => {
    const on = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(on.body.loyaltyEnabled).toBe(true);
    await ctx.prisma.loyaltyProgram.update({
      where: { organizationId: orgId },
      data: { enabled: false },
    });
    const off = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(off.body.loyaltyEnabled).toBe(false);
  });

  it('a visit confirmed by a client signed in to the app earns; refund takes it back as before', async () => {
    const app = await signIn('mobile');
    const id = await bookSignedIn(app, { channel: 'app' });
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    expect(visit).toMatchObject({ bookedInApp: true, channel: 'app' });
    expect(await cameAndPaid(id)).toBe(400);
    expect(await earned()).toBe(400);
    const detail = await ctx.http().get(`${base}/appointments/${id}`).set(owner.auth).expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${id}/payment`)
      .set(owner.auth)
      .send({ version: detail.body.version, paid: false })
      .expect(200);
    const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow();
    expect(account.balance).toBe(0);
  });

  it('the app session decides, not the channel the client sends', async () => {
    const app = await signIn('mobile');
    const id = await bookSignedIn(app, {});
    // The channel stays as sent (for "Skąd przyszli"), the visit still earns.
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    expect(visit).toMatchObject({ bookedInApp: true, channel: null });
    expect(await cameAndPaid(id)).toBe(400);
  });

  it('a hold sent with channel "app" (or bookedInApp) and confirmed with the email code earns nothing', async () => {
    const id = await bookWithCode({ channel: 'app', bookedInApp: true });
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    // "app" is kept only as the marketing channel of "Skąd przyszli".
    expect(visit).toMatchObject({ bookedInApp: false, channel: 'app' });
    expect(await cameAndPaid(id)).toBe(0);
    expect(await earned()).toBe(0);
  });

  it('the code step with "sign me in" (a website session) earns nothing either', async () => {
    const h = await holdAt({ channel: 'app' });
    await ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/code`)
      .send({ holdToken: h.holdToken, ...CLIENT })
      .expect(202);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/confirm`)
      .send({ holdToken: h.holdToken, code: lastCode(CLIENT.email), signIn: true })
      .expect(200);
    expect(await cameAndPaid(h.holdId)).toBe(0);
  });

  it('a visit booked on the booking page (link, QR, salon site, unknown) earns nothing', async () => {
    for (const extra of [{ channel: 'web' }, { channel: 'qr' }, { channel: 'embed' }, {}]) {
      const id = await bookWithCode(extra);
      expect(await cameAndPaid(id)).toBe(0);
    }
    expect(await earned()).toBe(0);
    expect(await ctx.prisma.loyaltyTransaction.count()).toBe(0);
  });

  it('signing in on the website does not count, even with channel "app" or its token as Bearer', async () => {
    const web = await signIn('web');
    for (const extra of [{ channel: 'web' }, { channel: 'app' }]) {
      const id = await bookSignedIn(web, extra);
      expect(await cameAndPaid(id)).toBe(0);
    }
    // The website's session token sent like the app does: still a website session.
    const token = web.Cookie!.split('=').slice(1).join('=');
    const id = await bookSignedIn(
      { Authorization: `Bearer ${decodeURIComponent(token)}` },
      {
        channel: 'app',
      },
    );
    expect(await cameAndPaid(id)).toBe(0);
    expect(await earned()).toBe(0);
  });

  it('moving a visit keeps how it was booked', async () => {
    const app = await signIn('mobile');
    const inApp = await bookSignedIn(app, { channel: 'app' });
    const byCode = await bookWithCode({ channel: 'app' });
    for (const id of [inApp, byCode]) {
      await ctx
        .http()
        .post(`/v1/client/appointments/${id}/reschedule`)
        .set(app)
        .send({ start: new Date(zonedToInstant(day, hour++ * 60, TZ)).toISOString() })
        .expect(200);
    }
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: inApp } })).toMatchObject({
      bookedInApp: true,
    });
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: byCode } })).toMatchObject(
      { bookedInApp: false },
    );
    expect(await cameAndPaid(inApp)).toBe(400);
    expect(await cameAndPaid(byCode)).toBe(0);
  });

  it('a visit the salon writes down earns nothing', async () => {
    const booked = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId,
        start: new Date(zonedToInstant(day, hour++ * 60, TZ)).toISOString(),
        customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
      })
      .expect(201);
    expect(await cameAndPaid(booked.body.id)).toBe(0);
    expect(await earned()).toBe(0);
  });
});
