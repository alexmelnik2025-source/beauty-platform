import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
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

/**
 * Audit 08.12.2026, stage 7: the end-to-end chains A–G across modules, each through the public
 * API only (client app, booking link, salon cabinet, reports). Data is made up (example.invalid);
 * e-mails stay in memory. The few direct database writes only move a visit into the past, so it
 * can be marked "came" — exactly as the other tests do.
 */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.audit@example.invalid';
const EWA = 'ewa.audit@example.invalid';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let slug: string;
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
let drinkId: string;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner.audit@example.invalid');
  const org = await createOrgWithLocation(ctx, owner, 'Audit Barber');
  orgId = org.orgId;
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const staff = [];
  for (const displayName of ['Kasia', 'Ola']) {
    const s = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName, serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${s.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      })
      .expect(200);
    staff.push(s.body.id as string);
  }
  [kasiaId, olaId] = staff as [string, string];
  await ctx
    .http()
    .put(`${base}/staff/${kasiaId}/languages`)
    .set(owner.auth)
    .send({ languages: ['pl', 'uk'] })
    .expect(200);
  drinkId = (
    await ctx.prisma.locationDrink.create({
      data: { locationId: org.locationId, name: 'Espresso', position: 0 },
    })
  ).id;
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({
      version: loc.body.version,
      onlineBookingEnabled: true,
      askMood: true,
      askDrink: true,
      drinks: ['coffee', 'tea'],
      ...LEGAL_TEXTS,
    })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

// ── Helpers ───────────────────────────────────────────

const at = (hh: number, date = day) => new Date(zonedToInstant(date, hh * 60, TZ)).toISOString();

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

/** Signs in through the client app (mobile session) and returns the auth header. */
async function appSignIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code: lastCode(email), clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

/** Books in the client app: hold, then confirm with the app session. */
async function appBook(
  auth: { Authorization: string },
  hh: number,
  extra: object = {},
  staffId: string | undefined = kasiaId,
) {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, ...(staffId ? { staffId } : {}), start: at(hh) })
    .expect(201);
  const res = await ctx
    .http()
    .post(`/v1/client/holds/${hold.body.holdId}/confirm`)
    .set(auth)
    .send({
      holdToken: hold.body.holdToken,
      name: 'Anna Testowa',
      phone: '+48600100200',
      locale: 'pl',
      acceptTerms: true,
      ...extra,
    })
    .expect(200);
  return {
    id: res.body.appointment.id as string,
    token: res.body.manageToken as string,
    body: res.body,
  };
}

/** Books by the booking link with the e-mail code (guest, no account). */
async function guestBook(email: string, hh: number, extra: object = {}) {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId: kasiaId, start: at(hh) })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/code`)
    .send({
      holdToken: hold.body.holdToken,
      name: 'Gość Testowy',
      phone: '+48600100300',
      email,
      locale: 'pl',
      acceptTerms: true,
    })
    .expect(202);
  const res = await ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
    .send({ holdToken: hold.body.holdToken, code: lastCode(email), ...extra })
    .expect(200);
  return { id: res.body.appointment.id as string, token: res.body.manageToken as string };
}

/** The visit took place two hours ago (moved into the past) and the salon marks it "came". */
async function came(appointmentId: string): Promise<{ version: number; date: string }> {
  const past = new Date(Date.now() - 2 * 60 * 60_000);
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: {
      startAt: past,
      endAt: new Date(past.getTime() + 30 * 60_000),
      blockedUntil: new Date(past.getTime() + 30 * 60_000),
    },
  });
  const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
  const res = await ctx
    .http()
    .post(`${base}/appointments/${appointmentId}/status`)
    .set(owner.auth)
    .send({ version: visit.version, status: 'completed' })
    .expect(200);
  return { version: res.body.version as number, date: localToday(past.getTime(), TZ) };
}

const pay = (id: string, version: number, method = 'cash', paid = true) =>
  ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(owner.auth)
    .send({ version, paid, ...(paid ? { method } : {}) });

const product = async (body: object) =>
  (await ctx.http().post(`${base}/products`).set(owner.auth).send(body).expect(201)).body as {
    id: string;
  };

const stockOf = async (productId: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

const version = async (id: string) =>
  (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } })).version;

async function enableStamps(): Promise<void> {
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({
      version: 0,
      enabled: true,
      mode: 'stamps',
      stampsPerVisit: 1,
      pointsPerUnit: 0,
      spendUnitGrosze: 10000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
    })
    .expect(200);
}

const drain = () => ctx.app.get(OutboxService).drain();

// ── Chains ────────────────────────────────────────────

describe('chain A — visit lifecycle (CH-A)', () => {
  it('search → service → master → time → mood + drink → confirm → calendar → e-mail → came → paid → report', async () => {
    // Search: the catalogue finds the salon by a service word and by the master's language.
    const found = await ctx
      .http()
      .get('/v1/public/locations')
      .query({ q: 'strzyżenie' })
      .expect(200);
    expect(found.body.items.map((s: { slug: string }) => s.slug)).toContain(slug);
    const byLanguage = await ctx
      .http()
      .get('/v1/public/locations')
      .query({ language: 'uk' })
      .expect(200);
    expect(byLanguage.body.items.map((s: { slug: string }) => s.slug)).toContain(slug);
    const noLanguage = await ctx
      .http()
      .get('/v1/public/locations')
      .query({ language: 'be' })
      .expect(200);
    expect(noLanguage.body.items.map((s: { slug: string }) => s.slug)).not.toContain(slug);

    // Salon page: services, masters, the wish questions.
    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(JSON.stringify(page.body)).toContain('Strzyżenie');
    expect(JSON.stringify(page.body)).toContain('Kasia');

    // Free time of Kasia.
    const free = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId: kasiaId, from: day, to: day })
      .expect(200);
    const times = free.body.slots.map((s: { time: string }) => s.time);
    expect(times).toContain('10:00');

    const auth = await appSignIn(ANNA);
    ctx.mail.clear();
    const visit = await appBook(auth, 10, {
      wishes: { mood: 'quiet', drinkId, note: 'Krótko po bokach' },
    });
    expect(visit.body.appointment).toMatchObject({ status: 'confirmed', time: '10:00' });

    // The slot is gone for the next client.
    const after = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId: kasiaId, from: day, to: day })
      .expect(200);
    expect(after.body.slots.map((s: { time: string }) => s.time)).not.toContain('10:00');

    // Salon calendar shows the visit with mood and drink.
    const calendar = await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(owner.auth)
      .expect(200);
    const row = calendar.body.find((a: { id: string }) => a.id === visit.id);
    expect(row).toBeTruthy();
    expect(JSON.stringify(row)).toMatch(/quiet/);
    expect(JSON.stringify(row)).toMatch(/Espresso/);

    // Notifications: the client's confirmation e-mail is rendered and sent (memory transport),
    // the salon gets an in-app notification.
    await drain();
    const subjects = ctx.mail.allTo(ANNA).map((m) => m.subject);
    expect(subjects.length).toBeGreaterThanOrEqual(1);
    const feed = await ctx.http().get('/v1/me/notifications').set(owner.auth).expect(200);
    expect(feed.body.some((n: { type: string }) => n.type === 'appointment.booked')).toBe(true);

    // The client sees it in "My visits".
    const mine = await ctx.http().get('/v1/client/appointments').set(auth).expect(200);
    expect(mine.body.items.map((a: { id: string }) => a.id)).toContain(visit.id);

    // Visit: came, paid in cash in the salon.
    const { version: v, date } = await came(visit.id);
    const paid = await pay(visit.id, v, 'cash').expect(200);
    expect(paid.body.paidAt).toEqual(expect.any(String));

    // Reports count exactly this visit.
    const report = await ctx
      .http()
      .get(`${base}/reports`)
      .query({ from: addDays(date, -1), to: addDays(date, 1) })
      .set(owner.auth)
      .expect(200);
    expect(report.body.totals).toMatchObject({ completed: 1, paid: 1, revenueGrosze: 8000 });
    const summary = await ctx
      .http()
      .get(`${base}/reports/day-summary`)
      .query({ date })
      .set(owner.auth)
      .expect(200);
    expect(summary.body.totalGrosze).toBe(8000);
  });
});

describe('chain B — cosmetics chosen at booking (CH-B)', () => {
  it('product at booking → reserved → salon notified → handed over → sold → stock → report', async () => {
    const pomade = await product({
      name: 'Pomada Audit',
      priceGrosze: 5900,
      stockQuantity: 3,
      inSalonShop: true,
    });
    const auth = await appSignIn(ANNA);
    const visit = await appBook(auth, 11, { products: [{ productId: pomade.id, quantity: 2 }] });

    // Reserved: the stock itself is unchanged, but only one piece is left for other clients.
    const mine = await ctx
      .http()
      .get(`/v1/client/appointments/${visit.id}/products`)
      .set(auth)
      .expect(200);
    expect(mine.body.reservations).toEqual([
      expect.objectContaining({ productId: pomade.id, quantity: 2, status: 'reserved' }),
    ]);
    expect(await stockOf(pomade.id)).toBe(3);

    // The salon is told (in-app notification lists the product) and sees it on the visit.
    const feed = await ctx.http().get('/v1/me/notifications').set(owner.auth).expect(200);
    const booked = feed.body.find((n: { type: string }) => n.type === 'appointment.booked');
    expect(JSON.stringify(booked.data)).toContain('Pomada Audit');
    const waiting = await ctx
      .http()
      .get(`${base}/appointments/${visit.id}/reservations`)
      .set(owner.auth)
      .expect(200);
    expect(waiting.body.reservations).toHaveLength(1);

    // Hand over at the visit = sale; pieces leave the stock once.
    const { version: v, date } = await came(visit.id);
    const reservationId = waiting.body.reservations[0].id;
    const hand = () =>
      ctx
        .http()
        .post(`${base}/appointments/${visit.id}/reservations/${reservationId}/hand-over`)
        .set(owner.auth)
        .send({});
    await hand().expect(200);
    const again = await hand();
    expect(again.status).toBe(409);
    expect(await stockOf(pomade.id)).toBe(1);
    expect(await ctx.prisma.productSale.count({ where: { appointmentId: visit.id } })).toBe(1);

    await pay(visit.id, await version(visit.id), 'card').expect(200);
    expect(v).toBeGreaterThan(0);
    const report = await ctx
      .http()
      .get(`${base}/reports`)
      .query({ from: date, to: date })
      .set(owner.auth)
      .expect(200);
    expect(report.body.products.totalGrosze).toBe(11800);
    expect(report.body.totals.revenueGrosze).toBe(8000);
  });
});

describe('chain C — used cosmetics recommended after the visit (CH-C)', () => {
  it('master marks used → visit closed → client sees it → puts it aside → handed over → sold', async () => {
    const wax = await product({
      name: 'Wosk Audit',
      priceGrosze: 4500,
      stockQuantity: 5,
      inSalonShop: true,
    });
    const auth = await appSignIn(ANNA);
    const first = await appBook(auth, 9);
    const { version: v } = await came(first.id);
    await ctx
      .http()
      .put(`${base}/appointments/${first.id}/used-products/${wax.id}`)
      .set(owner.auth)
      .send({ used: true })
      .expect(200);
    await pay(first.id, v).expect(200);

    const used = await ctx
      .http()
      .get(`/v1/client/appointments/${first.id}/products/used`)
      .set(auth)
      .expect(200);
    expect(JSON.stringify(used.body)).toContain('Wosk Audit');

    // "Odłóż na następną wizytę" → it waits on the next visit, handed over there.
    const next = await appBook(auth, 12);
    await ctx
      .http()
      .post(`/v1/client/appointments/${first.id}/products/next`)
      .set(auth)
      .send({ productId: wax.id })
      .expect((res) => expect([200, 201]).toContain(res.status));
    const waiting = await ctx
      .http()
      .get(`${base}/appointments/${next.id}/reservations`)
      .set(owner.auth)
      .expect(200);
    expect(waiting.body.reservations).toEqual([
      expect.objectContaining({ productId: wax.id, quantity: 1 }),
    ]);
    await came(next.id);
    await ctx
      .http()
      .post(
        `${base}/appointments/${next.id}/reservations/${waiting.body.reservations[0].id}/hand-over`,
      )
      .set(owner.auth)
      .send({})
      .expect(200);
    expect(await stockOf(wax.id)).toBe(4);
  });
});

describe('chain D — bonuses (CH-D)', () => {
  it('an app visit paid earns once, is shown in the wallet; paying twice or refunding twice does not double it', async () => {
    await enableStamps();
    const auth = await appSignIn(ANNA);
    const visit = await appBook(auth, 10);
    const { version: v } = await came(visit.id);
    const both = await Promise.all([pay(visit.id, v), pay(visit.id, v)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    // The same mark again changes nothing.
    await pay(visit.id, await version(visit.id)).expect(200);

    // The salon's cashback (5 % of the 80 zł service) lands in the wallet once.
    const wallet = await ctx.http().get('/v1/client/loyalty').set(auth).expect(200);
    expect(wallet.body.items).toHaveLength(1);
    const balance = wallet.body.items[0].balance as number;
    expect(balance).toBeGreaterThan(0);
    expect(wallet.body.items[0].lifetimeEarned).toBe(balance);
    expect(
      wallet.body.items[0].history.filter((h: { type: string }) => h.type === 'earn'),
    ).toHaveLength(1);
    const earned = await ctx.prisma.loyaltyTransaction.count({
      where: { appointmentId: visit.id, type: 'earn' },
    });
    expect(earned).toBe(1);

    // Refund takes it back, once.
    await pay(visit.id, await version(visit.id), 'cash', false).expect(200);
    await pay(visit.id, await version(visit.id), 'cash', false).expect(200);
    const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow();
    expect(account.balance).toBe(0);
  });

  it('a guest booking by the link earns nothing (owner rule 30.11)', async () => {
    await enableStamps();
    const visit = await guestBook(EWA, 10);
    const { version: v } = await came(visit.id);
    await pay(visit.id, v).expect(200);
    expect(await ctx.prisma.loyaltyTransaction.count()).toBe(0);
  });
});

describe('chain E — reschedule and cancel (CH-E)', () => {
  it('client moves, then cancels: calendar, slot, e-mails and the product reservation follow', async () => {
    const pomade = await product({
      name: 'Pomada E',
      priceGrosze: 3000,
      stockQuantity: 1,
      inSalonShop: true,
    });
    const auth = await appSignIn(ANNA);
    const visit = await appBook(auth, 10, { products: [{ productId: pomade.id, quantity: 1 }] });
    await drain();
    ctx.mail.clear();

    const moved = await ctx
      .http()
      .post(`/v1/client/appointments/${visit.id}/reschedule`)
      .set(auth)
      .send({ start: at(14) })
      .expect(200);
    expect(moved.body.time).toBe('14:00');
    const slots = async () =>
      (
        await ctx
          .http()
          .get(`/v1/public/locations/${slug}/availability`)
          .query({ serviceId, staffId: kasiaId, from: day, to: day })
          .expect(200)
      ).body.slots.map((s: { time: string }) => s.time) as string[];
    expect(await slots()).toContain('10:00');
    expect(await slots()).not.toContain('14:00');
    // The reservation moves with the visit.
    expect(
      await ctx.prisma.productReservation.count({
        where: { appointmentId: visit.id, status: 'reserved' },
      }),
    ).toBe(1);
    await drain();
    expect(ctx.mail.allTo(ANNA).length).toBeGreaterThanOrEqual(1);
    ctx.mail.clear();

    await ctx
      .http()
      .post(`/v1/client/appointments/${visit.id}/cancel`)
      .set(auth)
      .send({ reason: 'Choroba' })
      .expect(200);
    expect(await slots()).toContain('14:00');
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    expect(row.status).toBe('cancelled');
    // The piece is free again for other clients (a cancelled visit holds nothing).
    const shelf = await ctx.http().get(`/v1/public/locations/${slug}/products`).expect(200);
    expect(shelf.body.products[0]).toMatchObject({ id: pomade.id, available: true });
    // Cancelling again changes nothing; old reminders are not sent.
    const twice = await ctx
      .http()
      .post(`/v1/client/appointments/${visit.id}/cancel`)
      .set(auth)
      .send({});
    expect([200, 409]).toContain(twice.status);
    // Even when every queued message (reminders included) falls due now, nothing about the
    // cancelled visit except the cancellation itself reaches the client.
    await ctx.prisma
      .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending'`;
    await drain();
    const subjects = ctx.mail.allTo(ANNA).map((m) => m.subject);
    expect(subjects.filter((s) => /przypomn|reminder|jutro|wkrótce/i.test(s))).toEqual([]);
    expect(await ctx.prisma.notificationOutbox.count({ where: { status: 'pending' } })).toBe(0);
  });

  it('the salon moves a visit to another master: the old slot is free, the new master is busy', async () => {
    const auth = await appSignIn(ANNA);
    const visit = await appBook(auth, 10);
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/reschedule`)
      .set(owner.auth)
      .send({ version: await version(visit.id), start: at(10), staffId: olaId })
      .expect(200);
    const free = async (staffId: string) =>
      (
        await ctx
          .http()
          .get(`/v1/public/locations/${slug}/availability`)
          .query({ serviceId, staffId, from: day, to: day })
          .expect(200)
      ).body.slots.map((s: { time: string }) => s.time) as string[];
    expect(await free(kasiaId)).toContain('10:00');
    expect(await free(olaId)).not.toContain('10:00');
  });
});

describe('chain G — financial reconciliation (CH-G)', () => {
  it('visits, products, refunds and cancellations add up the same in the report, day summary, till and commissions', async () => {
    await ctx
      .http()
      .put(`${base}/reports/commissions/${kasiaId}`)
      .set(owner.auth)
      .send({ commissionPercent: 45.5 })
      .expect(200);
    const gel = await product({ name: 'Żel G', priceGrosze: 2333, stockQuantity: 10 });
    const auth = await appSignIn(ANNA);
    const a = await appBook(auth, 9);
    const b = await appBook(auth, 10, {}, olaId);
    const c = await appBook(auth, 11);
    const d = await appBook(auth, 12);
    const e = await appBook(auth, 13);

    // a: came, product ×2, paid cash. b: came, paid card. c: came, paid then refunded.
    // d: no-show. e: cancelled by the salon.
    const va = await came(a.id);
    await ctx
      .http()
      .post(`${base}/appointments/${a.id}/products`)
      .set(owner.auth)
      .send({ productId: gel.id, quantity: 2 })
      .expect((r) => expect([200, 201]).toContain(r.status));
    await pay(a.id, await version(a.id), 'cash').expect(200);
    await came(b.id);
    await pay(b.id, await version(b.id), 'card').expect(200);
    await came(c.id);
    await pay(c.id, await version(c.id), 'cash').expect(200);
    await pay(c.id, await version(c.id), 'cash', false).expect(200);
    const past = new Date(Date.now() - 2 * 60 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: d.id },
      data: {
        startAt: past,
        endAt: new Date(past.getTime() + 30 * 60_000),
        blockedUntil: new Date(past.getTime() + 30 * 60_000),
      },
    });
    await ctx
      .http()
      .post(`${base}/appointments/${d.id}/status`)
      .set(owner.auth)
      .send({ version: await version(d.id), status: 'no_show' })
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${e.id}/cancel`)
      .set(owner.auth)
      .send({ version: await version(e.id), reason: 'Salon zamknięty' })
      .expect(200);

    const date = va.date;
    const report = (
      await ctx
        .http()
        .get(`${base}/reports`)
        .query({ from: date, to: date })
        .set(owner.auth)
        .expect(200)
    ).body;
    // Two paid visits of 80 zł; the refunded one is not revenue.
    expect(report.totals).toMatchObject({ paid: 2, revenueGrosze: 16000, noShow: 1 });
    expect(report.products.totalGrosze).toBe(4666);
    const kasia = report.staff.find((s: { id: string }) => s.id === kasiaId);
    expect(kasia).toMatchObject({
      revenueGrosze: 8000,
      commissionPercent: 45.5,
      commissionGrosze: Math.round((8000 * 455) / 1000),
    });

    const summary = (
      await ctx
        .http()
        .get(`${base}/reports/day-summary`)
        .query({ date })
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(summary.totalGrosze).toBe(8000 + 4666 + 8000);
    expect(summary.payments).toEqual(
      expect.arrayContaining([
        { method: 'cash', amountGrosze: 12666 },
        { method: 'card', amountGrosze: 8000 },
      ]),
    );

    const till = (
      await ctx
        .http()
        .get(`${base}/reports/till-close`)
        .query({ date: localToday(Date.now(), TZ) })
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(till.visitsCashGrosze).toBe(12666);
    expect(till.expectedCashGrosze).toBe(12666);
    // Counting the till twice keeps one close for the day.
    const close = () =>
      ctx
        .http()
        .put(`${base}/reports/till-close`)
        .set(owner.auth)
        .send({ date: localToday(Date.now(), TZ), countedCashGrosze: 12666 });
    const closes = await Promise.all([close(), close()]);
    for (const r of closes) expect(r.status).toBeLessThan(500);
    expect(await ctx.prisma.tillClose.count()).toBe(1);
  });
});

describe('chain F — stock from the seller to the Market (CH-F, local part)', () => {
  it('delivery → Market shows it → reservation → hand-over → stock and history agree', async () => {
    const oil = await product({ name: 'Olejek F', priceGrosze: 4000, inSalonShop: true });
    // Not counted yet: available. Delivery starts counting.
    await ctx
      .http()
      .post(`${base}/products/delivery`)
      .set(owner.auth)
      .send({ items: [{ productId: oil.id, quantity: 1 }] })
      .expect((r) => expect([200, 201]).toContain(r.status));
    expect(await stockOf(oil.id)).toBe(1);
    const shelf = await ctx.http().get(`/v1/public/locations/${slug}/products`).expect(200);
    expect(shelf.body.products.find((p: { id: string }) => p.id === oil.id)).toMatchObject({
      available: true,
    });
    const auth = await appSignIn(ANNA);
    const visit = await appBook(auth, 10, { products: [{ productId: oil.id, quantity: 1 }] });
    // The last piece is spoken for: another client cannot take it.
    const other = await guestBook(EWA, 15);
    const refused = await ctx
      .http()
      .post(`/v1/public/appointments/${other.token}/products`)
      .send({ productId: oil.id });
    expect(refused.status).toBe(409);
    expectError(refused.body, 'OUT_OF_STOCK');
    // A write-off cannot take the reserved piece's stock below zero.
    const tooMuch = await ctx
      .http()
      .post(`${base}/products/${oil.id}/write-off`)
      .set(owner.auth)
      .send({ quantity: 2 });
    expect(tooMuch.status).toBe(409);
    await came(visit.id);
    const waiting = await ctx
      .http()
      .get(`${base}/appointments/${visit.id}/reservations`)
      .set(owner.auth)
      .expect(200);
    await ctx
      .http()
      .post(
        `${base}/appointments/${visit.id}/reservations/${waiting.body.reservations[0].id}/hand-over`,
      )
      .set(owner.auth)
      .send({})
      .expect(200);
    expect(await stockOf(oil.id)).toBe(0);
    const history = await ctx
      .http()
      .get(`${base}/products/${oil.id}/stock-history`)
      .set(owner.auth)
      .expect(200);
    expect(JSON.stringify(history.body)).toMatch(/delivery/);
    expect(JSON.stringify(history.body)).toMatch(/sale/);
  });
});
