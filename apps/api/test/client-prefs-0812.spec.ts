import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { VisitSummaryService } from '../src/visit-summary/visit-summary.service';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  PASSWORD,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner decisions of 08.12.2026:
 * - the client may turn off «Czym Cię stylizowaliśmy» (the products used at a visit), email and
 *   push: "Otrzymuj listę produktów użytych podczas wizyty";
 * - NB-5: the email confirmation and password reset links open the web app in the user's language.
 */

const TZ = 'Europe/Warsaw';
const HOUR_MS = 3_600_000;
const ANNA = 'anna.client@example.com';
const TOKEN = 'ExponentPushToken[AnnaPhone0000001]';

let ctx: TestContext;
let owner: SignedInUser;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

const drain = () => ctx.app.get(OutboxService).drain();
const summaries = () => ctx.app.get(VisitSummaryService);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  ({ locationId, slug } = org);
  base = `/v1/organizations/${org.orgId}/locations/${locationId}`;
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
  const loc = await ctx.http().get(base).set(owner.auth);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

async function signIn(email = ANNA): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function book(hh: number, email = ANNA, marketingConsent = false) {
  const start = new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({
      holdToken: h.body.holdToken,
      name: 'Anna Kowalska',
      phone: '+48 600 100 200',
      email,
      locale: 'pl',
      acceptTerms: true,
      marketingConsent,
    })
    .expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code })
    .expect(200);
  return c.body.appointment.id as string;
}

/** Marks the visit done, ended `hoursAgo` hours ago, with a product used at it. */
async function completedWithPomade(id: string, hoursAgo: number) {
  const end = new Date(Date.now() - hoursAgo * HOUR_MS);
  await ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(end.getTime() - 30 * 60_000),
      endAt: end,
      blockedUntil: end,
      status: 'completed',
    },
  });
  const product = await ctx.prisma.product.create({
    data: { locationId, name: 'Pomada', priceGrosze: 2500, inSalonShop: true },
  });
  await ctx.prisma.visitUsedProduct.create({ data: { appointmentId: id, productId: product.id } });
}

const setSummary = (auth: { Authorization: string }, receiveVisitSummary: boolean) =>
  ctx.http().patch('/v1/client/me').set(auth).send({ receiveVisitSummary }).expect(200);

describe('«Czym Cię stylizowaliśmy»: the client may turn it off', () => {
  it('is on by default; PATCH /client/me changes it, the language stays its own setting', async () => {
    const anna = await signIn();
    const me = await ctx.http().get('/v1/client/me').set(anna).expect(200);
    expect(registeredResponseSchema('ClientPerson').safeParse(me.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(me.body).toMatchObject({ email: ANNA, locale: 'pl', receiveVisitSummary: true });

    const off = await setSummary(anna, false);
    expect(off.body).toMatchObject({ locale: 'pl', receiveVisitSummary: false });
    const lang = await ctx
      .http()
      .patch('/v1/client/me')
      .set(anna)
      .send({ locale: 'en' })
      .expect(200);
    expect(lang.body).toMatchObject({ locale: 'en', receiveVisitSummary: false });
    await ctx.http().patch('/v1/client/me').set(anna).send({}).expect(400);
    await ctx.http().patch('/v1/client/me').send({ receiveVisitSummary: false }).expect(401);
  });

  it('turned off: no email and no push; a summary already queued is skipped; back on: it goes', async () => {
    const anna = await signIn();
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .set(anna)
      .send({ token: TOKEN, platform: 'ios' })
      .expect(204);
    const first = await book(10);
    await completedWithPomade(first, 3);
    await drain();
    ctx.clientPush.clear();
    ctx.mail.clear();

    // Queued while on, turned off before it went.
    expect(await summaries().run()).toBe(1);
    await setSummary(anna, false);
    await drain();
    expect(ctx.mail.sent.filter((m) => m.to === ANNA)).toHaveLength(0);
    expect(ctx.clientPush.to(TOKEN)).toHaveLength(0);
    expect(
      await ctx.prisma.notificationOutbox.findFirstOrThrow({ where: { type: 'visit_summary' } }),
    ).toMatchObject({ status: 'skipped' });

    // Off: not even queued.
    const second = await book(11);
    await completedWithPomade(second, 3);
    await drain();
    ctx.mail.clear();
    expect(await summaries().run()).toBe(0);

    // On again: the next one goes, by email and push.
    await setSummary(anna, true);
    expect(await summaries().run()).toBe(1);
    await drain();
    expect(ctx.mail.lastTo(ANNA)?.subject).toBe('Czym Cię stylizowaliśmy — Barber Centrum');
    expect(ctx.clientPush.to(TOKEN)).toEqual([
      expect.objectContaining({ data: { type: 'visit_summary', appointmentId: second } }),
    ]);
  });

  it('turned off: the "How was it?" email does not list the products instead', async () => {
    const current = await ctx.http().get(`${base}/review-settings`).set(owner.auth).expect(200);
    await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: current.body.version, enabled: true, requestHours: 2 })
      .expect(200);
    const anna = await signIn();
    await setSummary(anna, false);
    const id = await book(10, ANNA, true);
    await completedWithPomade(id, 3);
    await drain();
    expect(await ctx.app.get(ReviewRequestService).run()).toBe(1);
    expect(await summaries().run()).toBe(0);
    ctx.mail.clear();
    await drain();
    const toAnna = ctx.mail.sent.filter((m) => m.to === ANNA);
    expect(toAnna).toHaveLength(1);
    expect(toAnna[0]!.text).not.toContain('Pomada');
  });
});

describe('NB-5: account email links in the user’s language', () => {
  const register = (email: string, locale?: string) =>
    ctx
      .http()
      .post('/v1/auth/register')
      .send({ email, password: PASSWORD, name: 'John', ...(locale ? { locale } : {}) })
      .expect(202);

  it('the confirmation link opens the page in the language of the sign-up', async () => {
    await register('john@example.com', 'en');
    expect(ctx.mail.lastTo('john@example.com')?.text).toContain(
      'http://localhost:3000/en/verify-email?token=',
    );
    // "Send again" from a page in another language: that language.
    await ctx
      .http()
      .post('/v1/auth/resend-verification')
      .send({ email: 'john@example.com', locale: 'ru' })
      .expect(202);
    expect(ctx.mail.lastTo('john@example.com')?.text).toContain(
      'http://localhost:3000/ru/verify-email?token=',
    );
    await register('jan@example.com');
    expect(ctx.mail.lastTo('jan@example.com')?.text).toContain(
      'http://localhost:3000/pl/verify-email?token=',
    );
  });

  it('the reset link: the language of the request, else the account’s', async () => {
    await register('olena@example.com', 'uk');
    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'olena@example.com' })
      .expect(202);
    const stored = ctx.mail.lastTo('olena@example.com')!;
    expect(stored.lang).toBe('uk');
    expect(stored.text).toContain('http://localhost:3000/uk/reset-password?token=');

    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'olena@example.com', locale: 'en' })
      .expect(202);
    const asked = ctx.mail.lastTo('olena@example.com')!;
    expect(asked.lang).toBe('en');
    expect(asked.text).toContain('http://localhost:3000/en/reset-password?token=');
    // The link works.
    const token = /reset-password\?token=(\S+)/.exec(asked.text)?.[1];
    await ctx
      .http()
      .post('/v1/auth/reset-password')
      .send({ token: decodeURIComponent(token!), newPassword: 'another-long-password' })
      .expect(200);
  });
});
