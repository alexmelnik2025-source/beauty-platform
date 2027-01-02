import { RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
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
 * Audit 08.12.2026, stage 13: what isolation.spec.ts (salon ↔ salon, staff levels) does not
 * cover — one client against another client's visit through every client route, visit links,
 * the wrong kind of session, and the same money or stock operation sent twice or at once.
 */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.sec@example.invalid';
const EWA = 'ewa.sec@example.invalid';

let ctx: TestContext;
let owner: SignedInUser;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner.sec@example.invalid');
  const org = await createOrgWithLocation(ctx, owner, 'Sec Barber');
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
        intervals: [{ start: '08:00', end: '20:00' }],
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
  day = addDays(localToday(Date.now(), TZ), 3);
});

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

async function appSignIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code: lastCode(email), clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function appBook(auth: { Authorization: string }, hh: number, extra: object = {}) {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh) })
    .expect(201);
  const res = await ctx
    .http()
    .post(`/v1/client/holds/${hold.body.holdId}/confirm`)
    .set(auth)
    .send({
      holdToken: hold.body.holdToken,
      name: 'Klient Testowy',
      phone: '+48600100200',
      locale: 'pl',
      acceptTerms: true,
      ...extra,
    })
    .expect(200);
  return { id: res.body.appointment.id as string, token: res.body.manageToken as string };
}

async function came(appointmentId: string): Promise<number> {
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
  return res.body.version as number;
}

const product = async (body: object) =>
  (await ctx.http().post(`${base}/products`).set(owner.auth).send(body).expect(201)).body as {
    id: string;
  };

const stockOf = async (productId: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

/** Every route of the client app that takes a visit id (`/v1/client/...:id...`). */
function clientVisitRoutes(): string[] {
  const out: string[] = [];
  for (const wrapper of ctx.app.get(DiscoveryService).getControllers()) {
    const controller = wrapper.metatype as (new (...args: never[]) => unknown) | undefined;
    if (!controller) continue;
    const prefix = String(Reflect.getMetadata('path', controller) ?? '');
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const method = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
      const sub = Reflect.getMetadata('path', handler) as string | undefined;
      if (method === undefined || sub === undefined) continue;
      const path = ['/v1', prefix, sub]
        .map((p) => p.replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/');
      // A search alert has no visit; its own owner check is in search-alerts.spec.ts.
      if (path.startsWith('v1/client/search-alerts')) continue;
      if (path.startsWith('v1/client/') && path.includes(':id'))
        out.push(`${RequestMethod[method]} /${path}`);
    }
  }
  return out.sort();
}

describe('one client cannot reach another client’s visit (SEC-CLI-01)', () => {
  it('every client-app route with a visit id answers 404 for a stranger and changes nothing', async () => {
    const pomade = await product({
      name: 'Pomada',
      priceGrosze: 5000,
      stockQuantity: 5,
      inSalonShop: true,
    });
    const anna = await appSignIn(ANNA);
    const ewa = await appSignIn(EWA);
    const visit = await appBook(anna, 10, {
      wishes: { note: 'Prywatna notatka Anny' },
      products: [{ productId: pomade.id, quantity: 1 }],
    });
    const reservation = await ctx.prisma.productReservation.findFirstOrThrow({
      where: { appointmentId: visit.id },
    });
    const before = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: visit.id },
      include: { productReservations: true },
    });

    await ctx
      .http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send({ code: 'ZIMA20', percent: 20, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);

    const calls: Record<string, () => ReturnType<ReturnType<TestContext['http']>['get']>> = {
      'PUT /v1/client/appointments/:id/promo-code': () =>
        ctx
          .http()
          .put(`/v1/client/appointments/${visit.id}/promo-code`)
          .set(ewa)
          .send({ code: 'ZIMA20' }),
      'GET /v1/client/appointments/:id': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}`).set(ewa),
      'POST /v1/client/appointments/:id/cancel': () =>
        ctx.http().post(`/v1/client/appointments/${visit.id}/cancel`).set(ewa).send({}),
      'POST /v1/client/appointments/:id/reschedule': () =>
        ctx
          .http()
          .post(`/v1/client/appointments/${visit.id}/reschedule`)
          .set(ewa)
          .send({ start: at(15) }),
      'PUT /v1/client/appointments/:id/wishes': () =>
        ctx
          .http()
          .put(`/v1/client/appointments/${visit.id}/wishes`)
          .set(ewa)
          .send({ note: 'hacked' }),
      'GET /v1/client/appointments/:id/photos': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/photos`).set(ewa),
      'DELETE /v1/client/appointments/:id/photos/:photoId': () =>
        ctx
          .http()
          .delete(`/v1/client/appointments/${visit.id}/photos/00000000-0000-7000-8000-000000000000`)
          .set(ewa),
      'PUT /v1/client/appointments/:id/bonus': () =>
        ctx
          .http()
          .put(`/v1/client/appointments/${visit.id}/bonus`)
          .set(ewa)
          .send({ amountGrosze: 100 }),
      'GET /v1/client/appointments/:id/coupons': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/coupons`).set(ewa),
      'POST /v1/client/appointments/:id/coupons': () =>
        ctx
          .http()
          .post(`/v1/client/appointments/${visit.id}/coupons`)
          .set(ewa)
          .send({ couponId: '00000000-0000-7000-8000-000000000000' }),
      'POST /v1/client/appointments/:id/coupons/:couponId/remove': () =>
        ctx
          .http()
          .post(
            `/v1/client/appointments/${visit.id}/coupons/00000000-0000-7000-8000-000000000000/remove`,
          )
          .set(ewa)
          .send({}),
      'POST /v1/client/appointments/:id/calendar-link': () =>
        ctx.http().post(`/v1/client/appointments/${visit.id}/calendar-link`).set(ewa).send({}),
      'GET /v1/client/appointments/:id/review': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/review`).set(ewa),
      'PUT /v1/client/appointments/:id/review': () =>
        ctx
          .http()
          .put(`/v1/client/appointments/${visit.id}/review`)
          .set(ewa)
          .send({ rating: 1, text: 'hacked' }),
      'GET /v1/client/appointments/:id/products': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/products`).set(ewa),
      'POST /v1/client/appointments/:id/products': () =>
        ctx
          .http()
          .post(`/v1/client/appointments/${visit.id}/products`)
          .set(ewa)
          .send({ productId: pomade.id }),
      'GET /v1/client/appointments/:id/products/picks': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/products/picks`).set(ewa),
      'GET /v1/client/appointments/:id/products/used': () =>
        ctx.http().get(`/v1/client/appointments/${visit.id}/products/used`).set(ewa),
      'POST /v1/client/appointments/:id/products/pickup': () =>
        ctx
          .http()
          .post(`/v1/client/appointments/${visit.id}/products/pickup`)
          .set(ewa)
          .send({ productId: pomade.id }),
      'POST /v1/client/appointments/:id/products/next': () =>
        ctx
          .http()
          .post(`/v1/client/appointments/${visit.id}/products/next`)
          .set(ewa)
          .send({ productId: pomade.id }),
      'DELETE /v1/client/appointments/:id/products/next/:productId': () =>
        ctx
          .http()
          .delete(`/v1/client/appointments/${visit.id}/products/next/${pomade.id}`)
          .set(ewa),
      'DELETE /v1/client/appointments/:id/products/:reservationId': () =>
        ctx
          .http()
          .delete(`/v1/client/appointments/${visit.id}/products/${reservation.id}`)
          .set(ewa),
      'POST /v1/client/waitlist/:id/cancel': () =>
        ctx.http().post(`/v1/client/waitlist/${visit.id}/cancel`).set(ewa).send({}),
      'POST /v1/client/waitlist/:id/confirm': () =>
        ctx.http().post(`/v1/client/waitlist/${visit.id}/confirm`).set(ewa).send({}),
      'POST /v1/client/waitlist/:id/decline': () =>
        ctx.http().post(`/v1/client/waitlist/${visit.id}/decline`).set(ewa).send({}),
    };
    // A new client route with a visit id must be added here (and so be checked).
    expect(clientVisitRoutes()).toEqual(Object.keys(calls).sort());

    const leaks: string[] = [];
    for (const [label, call] of Object.entries(calls)) {
      const res = await call();
      if (res.status !== 404) leaks.push(`${res.status} ${label}`);
      expect(JSON.stringify(res.body ?? {})).not.toContain('Prywatna notatka Anny');
    }
    expect(leaks).toEqual([]);

    const after = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: visit.id },
      include: { productReservations: true },
    });
    expect(after).toEqual(before);
    expect(await ctx.prisma.visitReview.count()).toBe(0);
    const ewasList = await ctx.http().get('/v1/client/appointments').set(ewa).expect(200);
    expect(ewasList.body.items).toEqual([]);
  });

  it('a visit link opens only its own visit; a wrong or other token is 404', async () => {
    const anna = await appSignIn(ANNA);
    const ewa = await appSignIn(EWA);
    const a = await appBook(anna, 10);
    const e = await appBook(ewa, 12);
    const viaLink = await ctx.http().get(`/v1/public/appointments/${a.token}`).expect(200);
    expect(JSON.stringify(viaLink.body)).not.toContain(e.id);
    await ctx
      .http()
      .get(`/v1/public/appointments/${a.token.slice(0, -2)}xx`)
      .expect(404);
    await ctx.http().get(`/v1/public/appointments/${a.id}`).expect(404);
    // The visit id is not a token: a stranger cannot cancel by it.
    await ctx.http().post(`/v1/public/appointments/${e.id}/cancel`).send({}).expect(404);
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.status).toBe('confirmed');
  });
});

describe('the wrong kind of session (SEC-AUTH-01)', () => {
  it('client routes refuse no session and a salon session; salon routes refuse a client session', async () => {
    const anna = await appSignIn(ANNA);
    await ctx.http().get('/v1/client/appointments').expect(401);
    await ctx.http().get('/v1/client/appointments').set(owner.auth).expect(401);
    const salon = await ctx.http().get(`${base}/appointments`).query({ from: day, to: day });
    expect(salon.status).toBe(401);
    const asClient = await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(anna);
    expect([401, 403, 404]).toContain(asClient.status);
    await ctx.http().get('/v1/organizations').set(anna).expect(401);
    const forged = { Authorization: `${anna.Authorization.slice(0, -4)}AAAA` };
    await ctx.http().get('/v1/client/appointments').set(forged).expect(401);
    // Task A19L: every Market basket route, with no client, a salon or a forged session.
    const offer = '00000000-0000-7000-8000-000000000000';
    const basket = '/v1/client/market/basket';
    for (const session of [{}, owner.auth, forged]) {
      await ctx.http().get(basket).set(session).expect(401);
      await ctx.http().put(`${basket}/items/${offer}`).set(session).send({}).expect(401);
      await ctx.http().put(`${basket}/pickups/${slug}`).set(session).send({}).expect(401);
      await ctx.http().post(`${basket}/confirm`).set(session).send({}).expect(401);
      await ctx.http().post(`${basket}/merge`).set(session).send({}).expect(401);
      // Task A21: and the orders made from it.
      await ctx.http().get('/v1/client/market/orders').set(session).expect(401);
      await ctx.http().post('/v1/client/market/orders').set(session).send({}).expect(401);
    }
  });
});

describe('the same operation twice or at once (SEC-DUP-*)', () => {
  it('one hold confirmed twice at the same moment makes one visit and one confirmation', async () => {
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: at(10) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/code`)
      .send({
        holdToken: hold.body.holdToken,
        name: 'Gość',
        phone: '+48600100300',
        email: EWA,
        locale: 'pl',
        acceptTerms: true,
      })
      .expect(202);
    const code = lastCode(EWA);
    const confirm = () =>
      ctx
        .http()
        .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
        .send({ holdToken: hold.body.holdToken, code });
    const both = await Promise.all([confirm(), confirm()]);
    for (const r of both) expect(r.status).toBeLessThan(500);
    expect(both.some((r) => r.status === 200)).toBe(true);
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(1);
    ctx.mail.clear();
    await ctx.app.get(OutboxService).drain();
    const confirmations = ctx.mail
      .allTo(EWA)
      .filter((m) => !/kod|code/i.test(m.subject) && !/\b\d{6}\b/.test(m.subject));
    expect(confirmations.length).toBeLessThanOrEqual(1);
  });

  it('closing ("came") the same visit twice at once: one wins, one event', async () => {
    const anna = await appSignIn(ANNA);
    const visit = await appBook(anna, 10);
    const past = new Date(Date.now() - 2 * 60 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt: past, endAt: new Date(past.getTime() + 30 * 60_000) },
    });
    const v = (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).version;
    const close = () =>
      ctx
        .http()
        .post(`${base}/appointments/${visit.id}/status`)
        .set(owner.auth)
        .send({ version: v, status: 'completed' });
    const both = await Promise.all([close(), close()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const events = await ctx.prisma.appointmentEvent.findMany({
      where: { appointmentId: visit.id },
    });
    expect(events.filter((e) => JSON.stringify(e).includes('completed'))).toHaveLength(1);
  });

  it('the last piece sold twice at once: one sale, stock 0, never negative', async () => {
    const gel = await product({ name: 'Żel', priceGrosze: 2000, stockQuantity: 1 });
    const anna = await appSignIn(ANNA);
    const a = await appBook(anna, 9);
    const b = await appBook(anna, 11);
    await came(a.id);
    await came(b.id);
    const sell = (id: string) =>
      ctx
        .http()
        .post(`${base}/appointments/${id}/products`)
        .set(owner.auth)
        .send({ productId: gel.id, quantity: 1 });
    const both = await Promise.all([sell(a.id), sell(b.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf(gel.id)).toBe(0);
    expect(await ctx.prisma.productSale.count()).toBe(1);
    // Write-offs at once cannot go below zero either.
    await ctx
      .http()
      .post(`${base}/products/${gel.id}/restock`)
      .set(owner.auth)
      .send({ quantity: 1 })
      .expect((r) => expect([200, 201]).toContain(r.status));
    const writeOff = () =>
      ctx
        .http()
        .post(`${base}/products/${gel.id}/write-off`)
        .set(owner.auth)
        .send({ quantity: 1, note: 'uszkodzone' });
    const offs = await Promise.all([writeOff(), writeOff(), writeOff()]);
    expect(offs.filter((r) => r.status < 300)).toHaveLength(1);
    expect(await stockOf(gel.id)).toBe(0);
    const negative = await ctx.prisma.product.count({ where: { stockQuantity: { lt: 0 } } });
    expect(negative).toBe(0);
  });

  it('a removed sale returns its pieces once, even when removed twice at once', async () => {
    const gel = await product({ name: 'Żel', priceGrosze: 2000, stockQuantity: 2 });
    const anna = await appSignIn(ANNA);
    const a = await appBook(anna, 9);
    await came(a.id);
    const sold = await ctx
      .http()
      .post(`${base}/appointments/${a.id}/products`)
      .set(owner.auth)
      .send({ productId: gel.id, quantity: 2 })
      .expect(201);
    const saleId = sold.body.sales?.[0]?.id ?? sold.body.items?.[0]?.id;
    expect(saleId).toEqual(expect.any(String));
    expect(await stockOf(gel.id)).toBe(0);
    const remove = () =>
      ctx.http().delete(`${base}/appointments/${a.id}/products/${saleId}`).set(owner.auth);
    const both = await Promise.all([remove(), remove()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await stockOf(gel.id)).toBe(2);
  });

  it('the e-mail queue run twice at once sends each message once', async () => {
    const anna = await appSignIn(ANNA);
    ctx.mail.clear();
    await appBook(anna, 10);
    await appBook(anna, 12);
    const outbox = ctx.app.get(OutboxService);
    await Promise.all([outbox.drain(), outbox.drain(), outbox.drain()]);
    const sent = ctx.mail.sent.map((m) => `${m.to}|${m.subject}|${m.text}`);
    expect(ctx.mail.allTo(ANNA).length).toBeGreaterThanOrEqual(2);
    expect(new Set(sent).size).toBe(sent.length);
    // A later run finds nothing left to send.
    const before = ctx.mail.sent.length;
    await outbox.drain();
    expect(ctx.mail.sent.length).toBe(before);
  });

  it('a client cancels while the salon moves the same visit: one of them wins, the slot is consistent', async () => {
    const anna = await appSignIn(ANNA);
    const visit = await appBook(anna, 10);
    const v = (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).version;
    const [cancel, move] = await Promise.all([
      ctx.http().post(`/v1/client/appointments/${visit.id}/cancel`).set(anna).send({}),
      ctx
        .http()
        .post(`${base}/appointments/${visit.id}/reschedule`)
        .set(owner.auth)
        .send({ version: v, start: at(15) }),
    ]);
    expect(cancel.status).toBeLessThan(500);
    expect(move.status).toBeLessThan(500);
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    const free = (
      await ctx
        .http()
        .get(`/v1/public/locations/${slug}/availability`)
        .query({ serviceId, staffId, from: day, to: day })
        .expect(200)
    ).body.slots.map((s: { time: string }) => s.time) as string[];
    if (row.status === 'cancelled') {
      expect(free).toContain('10:00');
      expect(free).toContain('15:00');
    } else {
      expect(cancel.status).not.toBe(200);
      expect(free).not.toContain(new Date(row.startAt).getUTCHours() === 14 ? '15:00' : '10:00');
    }
  });
});
