import { AutoCompleteService, COMPLETION_DELAY } from '../src/booking/auto-complete.service';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('CO1 – visit completion, payment and reserved bonuses', () => {
  async function setup(expiresAt?: Date) {
    const auth = await signIn('mobile');
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: CLIENT.name, email: CLIENT.email, phone: CLIENT.phone },
    });
    const program = await ctx.prisma.loyaltyProgram.update({
      where: { organizationId: orgId },
      data: { spendPercent: 30, minimumBalanceGrosze: 0 },
    });
    const account = await ctx.prisma.loyaltyAccount.create({
      data: {
        customerId: customer.id,
        programId: program.id,
        balance: 3000,
        ...(expiresAt && {
          transactions: {
            create: {
              type: 'adjust',
              points: 3000,
              balanceAfter: 3000,
              dedupeKey: 'old',
              expiresAt,
            },
          },
        }),
      },
    });
    const hold = await holdAt({});
    const path = '/v1/client/holds/' + hold.holdId;
    const quote = await ctx
      .http()
      .post(path + '/bonus')
      .set(auth)
      .send({ holdToken: hold.holdToken })
      .expect(200);
    expect(quote.body.availableGrosze).toBe(2400);
    const confirm = (bonusGrosze: number) =>
      ctx
        .http()
        .post(path + '/confirm')
        .set(auth)
        .send({ ...CLIENT, holdToken: hold.holdToken, bonusGrosze });
    await confirm(2401).expect(409);
    await confirm(2400).expect(200);
    const id = hold.holdId;
    const read = () => ctx.prisma.loyaltyAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 2400 });
    return {
      id,
      auth,
      read,
      worker: ctx.app.get(AutoCompleteService),
      visit: () => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } }),
    };
  }
  async function past(id: string) {
    const endAt = new Date(Date.now() - 60_000);
    return ctx.prisma.appointment.update({
      where: { id },
      data: { startAt: new Date(endAt.getTime() - 30 * 60_000), endAt, blockedUntil: endAt },
    });
  }
  it('expires the released balance on cancellation without waiting for the hourly job', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const { id, read, auth } = await setup(expiresAt);
    vi.setSystemTime(expiresAt);
    try {
      await ctx
        .http()
        .post('/v1/client/appointments/' + id + '/cancel')
        .set(auth)
        .send({})
        .expect(200);
      expect(await read()).toMatchObject({ balance: 0, reservedGrosze: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the eligible part of an expired hold when a promo lowers the price', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const { id, read, auth, visit } = await setup(expiresAt);
    await ctx
      .http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send({ code: 'WINTER', percent: 50, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);
    vi.setSystemTime(expiresAt);
    try {
      await ctx
        .http()
        .put('/v1/client/appointments/' + id + '/promo-code')
        .set(auth)
        .send({ code: 'WINTER' })
        .expect(200);
      expect(await visit()).toMatchObject({ discountGrosze: 4000, reservedBonusGrosze: 1200 });
      expect(await read()).toMatchObject({ balance: 1200, reservedGrosze: 1200 });
      await ctx
        .http()
        .post('/v1/client/appointments/' + id + '/cancel')
        .set(auth)
        .send({})
        .expect(200);
      expect(await read()).toMatchObject({ balance: 0, reservedGrosze: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reprices reserved bonuses on the discounted service and does not debit twice on retry', async () => {
    const { id, read, auth, visit } = await setup();
    await ctx
      .http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send({ code: 'WINTER', percent: 50, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);
    for (let i = 0; i < 2; i++) {
      await ctx
        .http()
        .put('/v1/client/appointments/' + id + '/promo-code')
        .set(auth)
        .send({ code: 'winter' })
        .expect(200);
      expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 1200 });
      expect(await visit()).toMatchObject({ discountGrosze: 4000, reservedBonusGrosze: 1200 });
    }
  });

  it('F019: reconciles a promo, reserved bonuses, a gift voucher and the card remainder across roles', async () => {
    const { id, auth, read, visit } = await setup();
    await ctx
      .http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send({ code: 'WINTER', percent: 50, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);
    const clientPath = '/v1/client/appointments/' + id;
    const details = async () => (await ctx.http().get(clientPath).set(auth).expect(200)).body;
    await ctx
      .http()
      .put(clientPath + '/promo-code')
      .set(auth)
      .send({ code: 'winter' })
      .expect(200);
    // 80 zł less 50% leaves 40 zł. The 30% bonus cap drops from 24 to 12 zł.
    const promoCode = { code: 'WINTER', discountGrosze: 4000 };
    expect(await details()).toMatchObject({
      promoCode,
      discountGrosze: 4000,
      reservedBonusGrosze: 1200,
    });

    const a = await past(id);
    await ctx.prisma.location.update({
      where: { id: a.locationId },
      data: { settlementMode: 'required', countCash: true },
    });
    const staff = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: staff.userId,
        role: 'staff',
        locations: { create: [{ locationId: a.locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: staff.userId } });
    const path = base + '/appointments/' + id;
    const done = await ctx
      .http()
      .post(path + '/status')
      .set(staff.auth)
      .send({ version: a.version, status: 'completed' })
      .expect(200);
    expect(done.body).toMatchObject({ discountGrosze: 4000, paidBonusGrosze: 1200 });
    const voucher = await ctx.prisma.giftVoucher.create({
      data: { locationId: a.locationId, code: 'ABCD2345', amountGrosze: 2000, balanceGrosze: 2000 },
    });
    const checkout = {
      method: 'voucher',
      voucherCode: voucher.code,
      voucherGrosze: 2000,
      restMethod: 'card',
      totalGrosze: 2800,
      tipGrosze: 0,
    };
    const pay = (url: string, headers: SignedInUser['auth']) =>
      ctx
        .http()
        .post(url + '/payment')
        .set(headers)
        .send({ version: done.body.version, paid: true, checkout });
    const other = await createOrgWithLocation(ctx, owner, 'Other salon');
    await pay(
      `/v1/organizations/${other.orgId}/locations/${other.locationId}/appointments/${id}`,
      owner.auth,
    ).expect(404);
    expect((await visit()).paidAt).toBeNull();
    const balance = async () =>
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: voucher.id } })).balanceGrosze;
    expect(await balance()).toBe(2000);
    await pay(path, staff.auth).expect(200);
    await pay(path, staff.auth).expect(409);
    expect(await balance()).toBe(0);
    // The salon awards 5% of the 28 zł paid after the discount and bonuses.
    expect(await read()).toMatchObject({ reservedGrosze: 0, balance: 1940 });
    expect(await details()).toMatchObject({
      promoCode,
      discountGrosze: 4000,
      reservedBonusGrosze: 0,
      paidBonusGrosze: 1200,
      payment: {
        bonusGrosze: 1200,
        earnedBonusGrosze: 140,
        vouchers: [{ id: voucher.id, amountGrosze: 2000, balanceGrosze: 0 }],
      },
    });
    for (const user of [staff, owner]) {
      const report = await ctx
        .http()
        .get(base + '/reports/settlement')
        .set(user.auth)
        .query({ date: localToday(a.startAt.getTime(), TZ) })
        .expect(200);
      expect(report.body.staff).toMatchObject([
        {
          cardGrosze: 800,
          visits: [{ method: 'card', bonusGrosze: 1200, voucherGrosze: 2000, dueGrosze: 800 }],
        },
      ]);
    }
  });

  it('moves a visit with a code and reserved bonuses into better happy hours and reprices them', async () => {
    const { id, read, auth, visit } = await setup();
    await ctx
      .http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send({ code: 'WINTER', percent: 20, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);
    await ctx
      .http()
      .put('/v1/client/appointments/' + id + '/promo-code')
      .set(auth)
      .send({ code: 'winter' })
      .expect(200);
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 1920 });
    await ctx
      .http()
      .put(base + '/happy-hours')
      .set(owner.auth)
      .send({
        rules: [
          { weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00', discountPercent: 50 },
        ],
      })
      .expect(200);
    await ctx
      .http()
      .post(`/v1/client/appointments/${id}/reschedule`)
      .set(auth)
      .send({ start: new Date(zonedToInstant(day, hour++ * 60, TZ)).toISOString() })
      .expect(200);
    expect(await visit()).toMatchObject({
      priceGrosze: 4000,
      discountGrosze: 0,
      promoCodeId: null,
      reservedBonusGrosze: 1200,
    });
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 1200 });
  });
  it('reserves only available funds, releases on client cancellation and allows a new selection', async () => {
    const { id, read, auth } = await setup();
    const second = await bookSignedIn(auth, {});
    const reserve = (amountGrosze: number) =>
      ctx
        .http()
        .put('/v1/client/appointments/' + second + '/bonus')
        .set(auth)
        .send({ amountGrosze });
    await reserve(601).expect(409);
    await ctx
      .http()
      .post('/v1/client/appointments/' + id + '/cancel')
      .set(auth)
      .send({})
      .expect(200);
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 0 });
    await reserve(2100).expect(200);
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 2100 });
    await reserve(0).expect(200);
    expect((await read()).reservedGrosze).toBe(0);
  });
  it('does not race the writer of a backdated visit or lose that visit on the next pass', async () => {
    const { id, worker, read } = await setup();
    const a = await past(id);
    const createdAt = new Date(a.endAt.getTime() + COMPLETION_DELAY + 1);
    await ctx.prisma.appointment.update({ where: { id }, data: { createdAt } });
    expect(await worker.run(createdAt)).toBe(0);
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 2400 });
    expect(await worker.run(new Date(createdAt.getTime() + 60_000))).toBe(1);
    expect(await read()).toMatchObject({ balance: 600, reservedGrosze: 0 });
  });
  it('leaves a no-show alone and releases the hold before the deadline', async () => {
    const { id, read, worker } = await setup();
    const a = await past(id);
    await ctx
      .http()
      .post(base + '/appointments/' + id + '/status')
      .set(owner.auth)
      .send({ version: a.version, status: 'no_show' })
      .expect(200);
    expect(await worker.run(new Date(a.endAt.getTime() + COMPLETION_DELAY))).toBe(0);
    expect(await read()).toMatchObject({ balance: 3000, reservedGrosze: 0 });
  });
  it('completes at exactly +30 minutes once across workers, restricts corrections and records their author and values', async () => {
    const { id, read, worker, visit } = await setup();
    const a = await past(id);
    const staff = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: staff.userId,
        role: 'staff',
        locations: { create: [{ locationId: a.locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: staff.userId } });
    const due = a.endAt.getTime() + COMPLETION_DELAY;
    expect(await worker.run(new Date(due - 1))).toBe(0);
    expect(
      await Promise.all([worker.run(new Date(due)), worker.run(new Date(due))]).then((rows) =>
        rows.reduce((a, b) => a + b),
      ),
    ).toBe(1);
    const done = await visit();
    expect(done).toMatchObject({
      status: 'completed',
      bonusServiceGrosze: 2400,
      reservedBonusGrosze: 0,
    });
    expect(await read()).toMatchObject({ balance: 600, reservedGrosze: 0 });
    expect(
      await ctx.prisma.loyaltyTransaction.count({ where: { appointmentId: id, type: 'redeem' } }),
    ).toBe(1);
    expect(
      await ctx.prisma.appointmentEvent.count({
        where: { appointmentId: id, type: 'completed', actor: 'system' },
      }),
    ).toBe(1);
    const change = () =>
      ctx
        .http()
        .post(base + '/appointments/' + id + '/status')
        .send({ version: done.version, status: 'no_show' });
    await change().set(staff.auth).expect(403);
    const corrected = await change().set(owner.auth).expect(200);
    expect(corrected.body.history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'completed',
          actor: 'system',
          data: expect.objectContaining({ automatic: true }),
        }),
        expect.objectContaining({
          type: 'no_show',
          actorName: expect.any(String),
          data: { from: 'completed', to: 'no_show' },
        }),
      ]),
    );
    expect(
      await ctx.prisma.auditLog.findFirst({
        where: { entityId: id, action: 'appointment.no_show' },
      }),
    ).toMatchObject({ actorUserId: owner.userId, metadata: { from: 'completed', to: 'no_show' } });
    expect((await read()).balance).toBe(3000);
  });
  it('keeps the client payment locked and includes card tips in terminal receipts, never in revenue', async () => {
    const { id, read, worker, visit } = await setup();
    const a = await past(id);
    await worker.run(new Date(a.endAt.getTime() + COMPLETION_DELAY));
    const { version } = await visit();
    const pay = (body: object) =>
      ctx
        .http()
        .post(base + '/appointments/' + id + '/payment')
        .set(owner.auth)
        .send({ paid: true, version, ...body });
    await pay({ bonusGrosze: 100 }).expect(409);
    const checkout = { method: 'card', tipGrosze: 400, payTipNow: true, totalGrosze: 6000 };
    await pay({ checkout: { ...checkout, totalGrosze: 6001 } }).expect(409);
    await pay({ checkout }).expect(200);
    await pay({ checkout }).expect(409);
    expect(await visit()).toMatchObject({
      priceGrosze: 8000,
      tipMethod: 'card',
      tipGrosze: 400,
      bonusServiceGrosze: 2400,
    });
    expect((await read()).balance).toBe(880);
    expect(await ctx.prisma.tillMovement.findMany({ where: { tipAppointmentId: id } })).toEqual([
      expect.objectContaining({ kind: 'out', amountGrosze: 400, tipStaffId: staffId }),
    ]);
    const till = async (date: string) =>
      (
        await ctx
          .http()
          .get(base + '/reports/till-close')
          .query({ date })
          .set(owner.auth)
          .expect(200)
      ).body;
    expect((await till(localToday(Date.now(), TZ))).expectedCashGrosze).toBe(-400);
    const receipts = await till(localToday(Date.now(), TZ));
    expect(receipts.otherPayments).toContainEqual(
      expect.objectContaining({ method: 'card', totalGrosze: 6000 }),
    );
    expect(receipts.bonusesGrosze).toBe(2400);
    const summary = await ctx
      .http()
      .get(base + '/reports/day-summary')
      .query({ date: localToday(a.startAt.getTime(), TZ) })
      .set(owner.auth)
      .expect(200);
    expect(summary.body.staff[0]).toMatchObject({ tipsGrosze: 400, payoutGrosze: 0 });
    await pay({ paid: false, version: version + 1 }).expect(200);
    expect((await till(localToday(Date.now(), TZ))).expectedCashGrosze).toBe(0);
    expect((await read()).balance).toBe(3000);
  });

  it('splits cash and card, keeps deferred tips for payroll, and applies an extra service and discount', async () => {
    const { id, worker, visit } = await setup();
    const a = await past(id);
    await worker.run(new Date(a.endAt.getTime() + COMPLETION_DELAY));
    const checkout = {
      method: 'mixed',
      serviceIds: [serviceId],
      discountGrosze: 1000,
      tipGrosze: 500,
      cashGrosze: 4000,
      payTipNow: false,
      totalGrosze: 13100,
    };
    await ctx
      .http()
      .post(base + '/appointments/' + id + '/payment')
      .set(owner.auth)
      .send({ version: (await visit()).version, paid: true, checkout })
      .expect(200);
    const date = localToday(a.startAt.getTime(), TZ);
    const report = async (name: string) =>
      (
        await ctx
          .http()
          .get(base + '/reports/' + name)
          .query({ date: name === 'till-close' ? localToday(Date.now(), TZ) : date })
          .set(owner.auth)
          .expect(200)
      ).body;
    const till = await report('till-close');
    expect(till.expectedCashGrosze).toBe(4000);
    expect(till.otherPayments).toContainEqual(
      expect.objectContaining({ method: 'card', totalGrosze: 9100 }),
    );
    expect((await report('day-summary')).staff[0]).toMatchObject({
      tipsGrosze: 500,
      payoutGrosze: 500,
    });
  });
  it('C01 attributes mixed tender to the same lines as the till, down to one grosz', async () => {
    const { id, auth, worker, visit, read } = await setup();
    const reserve = (amountGrosze: number) =>
      ctx
        .http()
        .put('/v1/client/appointments/' + id + '/bonus')
        .set(auth)
        .send({ amountGrosze })
        .expect(200);
    await reserve(0);
    const voucher = (
      await ctx
        .http()
        .post(base + '/gift-vouchers')
        .set(owner.auth)
        .send({ amountGrosze: 1001 })
        .expect(201)
    ).body;
    await ctx
      .http()
      .post(base + '/gift-vouchers/' + voucher.id + '/redeem')
      .set(owner.auth)
      .send({ amountGrosze: 1001, appointmentId: id })
      .expect(200);
    await reserve(2400);
    const a = await past(id);
    await worker.run(new Date(+a.endAt + COMPLETION_DELAY));
    const url = base + '/appointments/' + id;
    const product = (
      await ctx
        .http()
        .post(base + '/products')
        .set(owner.auth)
        .send({ name: 'Serum', priceGrosze: 1501, stockQuantity: 3 })
        .expect(201)
    ).body;
    const sale = await ctx
      .http()
      .post(url + '/products')
      .set(owner.auth)
      .send({ productId: product.id, quantity: 2 })
      .expect(201);
    const stock = async () =>
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity;
    const date = localToday(+a.startAt, TZ);
    const report = async (name: string) =>
      (
        await ctx
          .http()
          .get(base + '/reports/' + name)
          .query({ date: name === 'till-close' ? localToday(Date.now(), TZ) : date })
          .set(owner.auth)
          .expect(200)
      ).body;
    const pay = (version: number, checkout?: object) =>
      ctx
        .http()
        .post(url + '/payment')
        .set(owner.auth)
        .send({ version, paid: !!checkout, checkout });
    // Service 8000 - 499 discount - 1001 voucher - 2400 bonus = 4100. Products 3002.
    const split = {
      method: 'mixed',
      cashGrosze: 4100,
      discountGrosze: 499,
      tipGrosze: 101,
      payTipNow: false,
      totalGrosze: 7203,
    };
    const { version } = await visit();
    await pay(version, { ...split, totalGrosze: 7202 }).expect(409);
    await pay(version, { ...split, cashGrosze: 7103 }).expect(409);
    await pay(version, split).expect(200);
    expect(await stock()).toBe(1);
    expect(await report('till-close')).toMatchObject({
      visitsCashGrosze: 4100,
      visitsProductsGrosze: 0,
      otherPayments: [{ method: 'card', productsGrosze: 3002, totalGrosze: 3103 }],
    });
    const net = await report('day-net');
    expect(net.revenueGrosze).toBe(10503);
    expect(net.payments).toHaveLength(4);
    expect(net.payments).toEqual(
      expect.arrayContaining([
        { method: 'cash', amountGrosze: 4100 },
        { method: 'card', amountGrosze: 3002 },
        { method: 'voucher', amountGrosze: 1001 },
        { method: 'bonus', amountGrosze: 2400 },
      ]),
    );
    expect(net.services.lines[0].methods).toEqual(['cash', 'voucher', 'bonus']);
    expect(net.products.lines[0].methods).toEqual(['card']);

    await pay((await visit()).version).expect(200);
    expect((await read()).balance).toBe(3000);
    // The earlier voucher redemption and the sale are independent of checkout.
    expect(await stock()).toBe(1);
    const resplit = { ...split, totalGrosze: 9603, cashGrosze: 6501 };
    await pay((await visit()).version, resplit).expect(200);
    const again = await report('day-net');
    expect(again.payments).toContainEqual({ method: 'card', amountGrosze: 3001 });
    expect(again.services.lines[0].methods).toEqual(['cash', 'voucher']);
    expect(again.products.lines[0].methods).toEqual(['card', 'cash']);
    expect(await stock()).toBe(1);
    await pay((await visit()).version).expect(200);
    await ctx
      .http()
      .delete(url + '/products/' + sale.body.sales[0].id)
      .set(owner.auth)
      .expect(200);
    expect(await stock()).toBe(3);
  });

  it('charges only a valid salon voucher and reverses the checkout use with the payment', async () => {
    const { id, worker, visit } = await setup();
    const a = await past(id);
    await worker.run(new Date(a.endAt.getTime() + COMPLETION_DELAY));
    const voucher = await ctx.prisma.giftVoucher.create({
      data: { locationId: a.locationId, code: 'ACDEFGHK', amountGrosze: 6000, balanceGrosze: 6000 },
    });
    const balance = async () =>
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: voucher.id } })).balanceGrosze;
    const pay = async (voucherCode?: string, status = 200) => {
      const checkout = voucherCode
        ? { method: 'voucher', tipGrosze: 0, totalGrosze: 5600, voucherCode }
        : undefined;
      const { version } = await visit();
      await ctx
        .http()
        .post(base + '/appointments/' + id + '/payment')
        .set(owner.auth)
        .send({ paid: !!checkout, version, checkout })
        .expect(status);
    };
    await pay('invalid', 409);
    await pay(voucher.code);
    expect(await balance()).toBe(400);
    await pay();
    expect(await balance()).toBe(6000);
  });
});
