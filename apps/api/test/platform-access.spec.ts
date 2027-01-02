import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { CONFIRMED_FOR_MS } from '../src/admin/platform-admin.guard';
import { OutboxService } from '../src/booking/outbox.service';
import type { PlatformChannel } from '../src/generated/prisma/client';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createTestApp,
  LOCATION,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { clientLogin, createOffer, openSalon, pickupSlots, type Salon } from './market-fixture';
import { sampleImage } from './profile-image';

let ctx: TestContext;
let admin: SignedInUser;
let owner: SignedInUser;
let salon: Salon;
let panel: string;
let base: string;
let history: string;
let page: string;
let serviceId: string;
const reason = 'Sprawdzenie zgody';
const decision = { channel: 'invib', reason, stopped: true, version: 0 };
const change = (channel: PlatformChannel, version = 0, stopped = true) =>
  ctx
    .http()
    .patch(panel)
    .set(admin.auth)
    .send({ ...decision, channel, version, stopped });
const reply = (stop: string, auth = owner.auth, path = history) =>
  ctx
    .http()
    .post(path + '/' + stop + '/reply')
    .set(auth)
    .send({ text: 'Proszę o sprawdzenie.' });

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  owner = await signUp(ctx, 'owner@example.com');
  salon = await openSalon(ctx, owner, 'Studio');
  panel = '/v1/admin/locations/' + salon.locationId + '/platform-access';
  base = '/v1/organizations/' + salon.orgId + '/locations/' + salon.locationId;
  history = base + '/platform-access';
  page = '/v1/public/locations/' + salon.slug;
  serviceId = (
    await ctx.prisma.service.findFirstOrThrow({ where: { locationId: salon.locationId } })
  ).id;
  ctx.mail.clear();
});

it('limits decisions to the platform and replies to active owners of the correct organization and branch', async () => {
  await ctx.http().patch(panel).send(decision).expect(401);
  await ctx.http().patch(panel).set(owner.auth).send(decision).expect(404);
  await ctx
    .http()
    .patch(panel)
    .set(admin.auth)
    .send({ ...decision, reason: '  ' })
    .expect(400);
  const { body: stop } = await change('invib').expect(200);
  const member = await signUp(ctx, 'team@example.com');
  const organizationId = salon.orgId;
  const membership = await ctx.prisma.membership.create({
    data: {
      organizationId,
      userId: member.userId,
      role: 'manager',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  for (const role of ['manager', 'reception', 'specialist_pro', 'specialist'] as const) {
    if (role !== 'manager')
      await ctx.prisma.membership.update({
        where: { id: membership.id },
        data: {
          role: 'staff',
          staffAccess: role,
          permissionOverrides: { manageSettings: true, manageShop: true },
        },
      });
    await ctx.http().patch(panel).set(member.auth).send(decision).expect(404);
    await ctx.http().get(panel).set(member.auth).expect(404);
    await ctx.http().get(history).set(member.auth).expect(403);
    await reply(stop.id, member.auth).expect(403);
  }
  await ctx.prisma.membership.delete({ where: { id: membership.id } });
  await reply(stop.id, member.auth).expect(404);
  const other = await openSalon(ctx, member, 'Other');
  await ctx.http().get(history).set(member.auth).expect(404);
  await reply(stop.id, member.auth).expect(404);
  await reply(
    stop.id,
    member.auth,
    '/v1/organizations/' + other.orgId + '/locations/' + salon.locationId + '/platform-access',
  ).expect(404);
  const { body: branch } = await ctx
    .http()
    .post('/v1/organizations/' + organizationId + '/locations')
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Studio East' })
    .expect(201);
  const branchHistory =
    '/v1/organizations/' + organizationId + '/locations/' + branch.id + '/platform-access';
  await ctx.http().get(branchHistory).set(owner.auth).expect(200, []);
  await reply(stop.id, owner.auth, branchHistory).expect(404);
  await reply(stop.id).expect(201);
});

it('records each decision and one reply even under races, and never edits or deletes the history', async () => {
  const results = await Promise.all([change('market'), change('market')]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const stop = results.find((r) => r.status === 200)!.body;
  await ctx
    .http()
    .post(history + '/' + stop.id + '/reply')
    .set(owner.auth)
    .send({ text: '  ' })
    .expect(400);
  const replies = await Promise.all([reply(stop.id), reply(stop.id)]);
  expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
  const { body: resume } = await change('market', 1, false).expect(200);
  await reply(resume.id).expect(404);
  await change('market').expect(409);
  const { body: next } = await change('market', 2).expect(200);
  await reply(next.id).expect(201);
  const { body: events } = await ctx.http().get(panel).set(admin.auth).expect(200);
  expect(events).toMatchObject([
    { action: 'reply', version: 3, actorUserId: owner.userId },
    { action: 'stop', version: 3 },
    { action: 'resume', version: 2 },
    { action: 'reply', version: 1, actorUserId: owner.userId },
    { action: 'stop', version: 1, text: reason, actorUserId: admin.userId },
  ]);
  const { body: own } = await ctx.http().get(history).set(owner.auth).expect(200);
  expect(own).toHaveLength(5);
  for (const row of own) expect(row).not.toHaveProperty('actorUserId');
  await ctx
    .http()
    .delete(panel + '/' + stop.id)
    .set(admin.auth)
    .expect(404);
  const where = { id: stop.id };
  await expect(
    ctx.prisma.platformAccessEvent.update({ where, data: { text: 'edit' } }),
  ).rejects.toThrow(/append-only/);
  await expect(ctx.prisma.platformAccessEvent.delete({ where })).rejects.toThrow(/append-only/);
  expect(
    await ctx.prisma.notificationOutbox.count({ where: { type: 'salon_platform_access' } }),
  ).toBe(3);
});

it('delivers the reason once via the outbox, using current owners and their languages', async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  const member = await ctx.prisma.membership.create({
    data: { role: 'owner', organizationId: salon.orgId, userId: manager.userId },
  });
  ctx.mail.clear();
  await change('booking').expect(200);
  await ctx.prisma.membership.update({ where: { id: member.id }, data: { role: 'manager' } });
  const queue = ctx.app.get(OutboxService);
  await queue.drain();
  await queue.drain();
  expect(ctx.mail.sent).toMatchObject([
    {
      to: owner.email,
      lang: 'pl',
      subject: expect.stringContaining('Rezerwacje online'),
      text: expect.stringContaining(reason),
    },
  ]);
  expect(ctx.mail.sent[0]!.text).toContain('jeden raz');
  await ctx.prisma.user.update({ where: { id: owner.userId }, data: { locale: 'uk' } });
  await change('booking', 1, false).expect(200);
  await queue.drain();
  expect(ctx.mail.lastTo(owner.email)?.subject).toContain('Доступ відновлено');
});

it('stops new holds and confirmation of outstanding holds, preserving visits and Market', async () => {
  const offer = await createOffer(ctx, salon, 'Comb', 1200);
  const day = addDays(localToday(Date.now(), 'Europe/Warsaw'), 3);
  const at = (hour: number) =>
    new Date(zonedToInstant(day, hour * 60, 'Europe/Warsaw')).toISOString();
  const hold = (hour: number) =>
    ctx
      .http()
      .post(page + '/holds')
      .send({ serviceId, staffId: salon.staffId, start: at(hour) });
  async function prepare(hour: number) {
    const {
      body: { holdId, holdToken },
    } = await hold(hour).expect(201);
    const path = '/v1/public/holds/' + holdId;
    const email = 'client@example.com';
    await ctx
      .http()
      .post(path + '/code')
      .send({
        holdToken,
        email,
        phone: '+48600100200',
        name: 'Anna',
        acceptTerms: true,
        locale: 'pl',
      })
      .expect(202);
    const code = ctx.mail.lastTo(email)!.text.match(/\b\d{6}\b/)![0];
    return {
      holdId,
      confirm: () =>
        ctx
          .http()
          .post(path + '/confirm')
          .send({ holdToken, code }),
    };
  }
  const visit = await prepare(10);
  await visit.confirm().expect(200);
  const pending = await prepare(11);
  await change('booking').expect(200);
  await ctx.http().get(page).expect(404);
  expect((await ctx.http().get('/v1/public/locations').expect(200)).body.items).toEqual([]);
  await hold(12).expect(404);
  await pending.confirm().expect(404);
  await ctx
    .http()
    .get('/v1/public/shop/products/' + offer.catalogProductId)
    .expect(200);
  const booked = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.holdId } });
  expect(booked.status).toBe('confirmed');
  await ctx
    .http()
    .post(base + '/appointments/' + visit.holdId + '/reschedule')
    .set(owner.auth)
    .send({ version: booked.version, start: at(13) })
    .expect(200);
  await change('booking', 1, false).expect(200);
  await pending.confirm().expect(200);
});

it('withdraws Market offers including an agreed basket, while the salon can process existing orders', async () => {
  const offer = await createOffer(ctx, salon, 'Comb', 1200);
  const auth = await clientLogin(ctx, 'buyer@example.com');
  const pickupAt = (await pickupSlots(ctx, salon)).at(-1);
  const single = () =>
    ctx
      .http()
      .post('/v1/client/locations/' + salon.slug + '/shop/pickups')
      .set(auth)
      .send({ locale: 'pl', pickupAt, items: [{ productId: offer.marketOfferId, quantity: 1 }] });
  const { body: order } = await single().expect(201);
  const path = '/v1/client/market/basket';
  const read = async () => (await ctx.http().get(path).set(auth).expect(200)).body;
  await ctx
    .http()
    .put(path + '/items/' + offer.marketOfferId)
    .set(auth)
    .send({ revision: 0, quantity: 1 })
    .expect(200);
  const { revision } = await read();
  await ctx
    .http()
    .put(path + '/pickups/' + salon.slug)
    .set(auth)
    .send({ revision, pickupAt })
    .expect(200);
  const { version } = (await read()).calculation;
  await ctx
    .http()
    .post(path + '/confirm')
    .set(auth)
    .send({ version })
    .expect(200);
  await change('market').expect(200);
  await ctx.http().get(page).expect(200);
  await ctx
    .http()
    .get('/v1/public/shop/products/' + offer.catalogProductId)
    .expect(404);
  await single().expect(404);
  await ctx
    .http()
    .post('/v1/client/market/orders')
    .set(auth)
    .set('Idempotency-Key', randomUUID())
    .send({ version })
    .expect(409);
  expect(await ctx.prisma.shopOrder.count()).toBe(1);
  await ctx
    .http()
    .post(base + '/shop/orders/' + order.id + '/status')
    .set(owner.auth)
    .send({ status: 'accepted' })
    .expect(200);
  await change('market', 1, false).expect(200);
  await ctx
    .http()
    .get('/v1/public/shop/products/' + offer.catalogProductId)
    .expect(200);
});

it('hides work examples including their direct URLs, without touching portraits or deleting work', async () => {
  const bytes = await sampleImage('jpeg');
  const path = base + '/photos/portfolio/' + salon.staffId;
  const upload = () =>
    ctx
      .http()
      .post(path)
      .query({ serviceId, caption: 'Example' })
      .set(owner.auth)
      .set('Content-Type', 'image/jpeg')
      .send(bytes);
  await upload().expect(204);
  const portrait = await ctx.prisma.photo.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staffId,
      contentType: 'image/jpeg',
      sizeBytes: bytes.length,
      data: bytes,
    },
  });
  const profile = async () => (await ctx.http().get(page).expect(200)).body.staff[0];
  const work = (await profile()).portfolio[0];
  await ctx.http().get(work.url).expect('Cache-Control', 'no-store').expect(200);
  await change('invib').expect(200);
  expect((await profile()).portfolio).toBeUndefined();
  await ctx.http().get(work.url).expect(404);
  await ctx
    .http()
    .get('/v1/public/photos/' + portrait.id)
    .expect(200);
  await upload().expect(403);
  await ctx
    .http()
    .get(path)
    .set(owner.auth)
    .expect(200, [{ ...work, invib: null }]);
  await change('invib', 1, false).expect(200);
  expect((await profile()).portfolio).toEqual([work]);
  await ctx.http().get(work.url).expect(200);
});

it('keeps each stop separate from the salon settings and sibling branches', async () => {
  const { body: branch } = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Studio West' })
    .expect(201);
  await ctx.prisma.location.update({
    where: { id: branch.id },
    data: { onlineBookingEnabled: true },
  });
  await Promise.all([
    change('market').expect(200),
    change('booking').expect(200),
    change('invib').expect(200),
  ]);
  await ctx
    .http()
    .get('/v1/public/locations/' + branch.slug)
    .expect(200);
  const own = await ctx.http().get(base).set(owner.auth).expect(200);
  expect(own.body.onlineBookingEnabled).toBe(true);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: own.body.version, onlineBookingEnabled: true })
    .expect(200);
  await ctx.http().get(page).expect(404);
  await change('market', 1, false).expect(200);
  await ctx.http().get(page).expect(404);
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: { onlineBookingEnabled: false },
  });
  await change('booking', 1, false).expect(200);
  await ctx.http().get(page).expect(404);
  expect(await ctx.prisma.platformAccess.findMany({ where: { stopped: true } })).toMatchObject([
    { locationId: salon.locationId, channel: 'invib' },
  ]);
});

it('withdraws the salon from search, suggestions, favourites and the Market catalogue, and back', async () => {
  await createOffer(ctx, salon, 'Comb', 1200);
  const client = await clientLogin(ctx, 'client@example.com');
  const favourites = '/v1/client/favorite-specialists';
  await ctx
    .http()
    .put(favourites + '/' + salon.staffId)
    .set(client)
    .expect(204);
  const post = async (path: string, body: object) =>
    (await ctx.http().post(path).send(body).expect(200)).body;
  const seen = async () => {
    const found = await post('/v1/public/offers/search', { q: 'Cut' });
    const words = await post('/v1/public/offers/suggestions', { q: 'Kasia' });
    const places = await post('/v1/public/offers/suggestions', { q: 'Studio' });
    const saved = (await ctx.http().get(favourites).set(client).expect(200)).body;
    const market = (
      await ctx
        .http()
        .get('/v1/public/shop/products')
        .query({ country: 'PL', currency: 'PLN', q: 'Comb' })
        .expect(200)
    ).body;
    return {
      offers: found.items.length,
      people: words.specialists.length,
      salons: places.salons.length,
      // A favourite stays in the client's list, only without booking.
      favourites: saved.items.filter((f: { bookable: boolean }) => f.bookable).length,
      products: market.products.length,
    };
  };
  const all = { offers: 1, people: 1, salons: 1, favourites: 1, products: 1 };
  expect(await seen()).toEqual(all);
  await change('market').expect(200);
  expect(await seen()).toEqual({ ...all, products: 0 });
  await change('booking').expect(200);
  expect(await seen()).toEqual({ offers: 0, people: 0, salons: 0, favourites: 0, products: 0 });
  await change('market', 1, false).expect(200);
  await change('booking', 1, false).expect(200);
  expect(await seen()).toEqual(all);
});

it('needs the second step to read, and a fresh one to decide', async () => {
  await ctx.prisma.panelSession.updateMany({
    data: { confirmedAt: new Date(Date.now() - CONFIRMED_FOR_MS - 1_000) },
  });
  await ctx.http().get(panel).set(admin.auth).expect(200, []);
  expect((await change('booking').expect(403)).body.error.code).toBe('PANEL_CONFIRM');
  await ctx.prisma.panelSession.deleteMany();
  const read = await ctx.http().get(panel).set(admin.auth).expect(403);
  expect(read.body.error.code).toBe('PANEL_LOCKED');
  expect((await change('booking').expect(403)).body.error.code).toBe('PANEL_LOCKED');
  expect(await ctx.prisma.platformAccess.count()).toBe(0);
});
