import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import type { Prisma } from '../src/generated/prisma/client';
import { instantToLocal } from '../src/scheduling/time';
import type { ClientOrderResponse } from '../src/shop/market-basket.schemas';
import { ReservationsService } from '../src/shop/reservations.service';
import { deliverPush } from './audit-notif-helpers';
import { createTestApp, resetState, signUp, type SignedInUser, type TestContext } from './helpers';
import {
  clientLogin,
  createOffer,
  openSalon,
  pickupSlots,
  type Auth,
  type Offer,
  type Salon,
} from './market-fixture';
import { verifiedSeller } from './seller-fixture';

/**
 * The salon learns on the phone about a new shop order and one its client cancelled. North and
 * Branch are two locations of one company, South is another company.
 */
const ANNA = 'anna.alerts@example.com';
const BASKET = '/v1/client/market/basket';
const ORDERS = '/v1/client/market/orders';
const NEW = 'shop.order_new';
const CANCELLED = 'shop.order_cancelled';

let ctx: TestContext;
let anna: Auth;
let north: Salon;
let branch: Salon;
let south: Salon;
let comb: Offer;
let brush: Offer;
let razor: Offer;

async function member(
  email: string,
  data: Omit<Prisma.MembershipUncheckedCreateInput, 'userId' | 'organizationId'>,
  salon = north,
) {
  const user = await signUp(ctx, email);
  await ctx.prisma.membership.create({
    data: {
      ...data,
      userId: user.userId,
      organizationId: salon.orgId,
      locations: { create: { locationId: salon.locationId } },
    },
  });
  return user;
}

/** Confirms a basket of one piece of each offer; returns the call that orders it. */
async function basket(lines: [Offer, Salon][]) {
  ctx.app.get(RateLimiterService).reset();
  const read = async () => (await ctx.http().get(BASKET).set(anna).expect(200)).body;
  const put = async (path: string, body: object) => {
    const { revision } = await read();
    await ctx
      .http()
      .put(BASKET + path)
      .set(anna)
      .send({ ...body, revision })
      .expect(200);
  };
  for (const [offer] of lines) await put(`/items/${offer.marketOfferId}`, { quantity: 1 });
  for (const salon of new Set(lines.map(([, salon]) => salon)))
    await put(`/pickups/${salon.slug}`, { pickupAt: (await pickupSlots(ctx, salon)).at(-1) });
  const { version } = (await read()).calculation;
  await ctx.http().post(`${BASKET}/confirm`).set(anna).send({ version }).expect(200);
  const key = randomUUID();
  return () => ctx.http().post(ORDERS).set(anna).set('Idempotency-Key', key).send({ version });
}
async function ordered(...lines: [Offer, Salon][]): Promise<ClientOrderResponse> {
  return (await (await basket(lines))().expect(201)).body.order;
}
const partAt = (order: ClientOrderResponse, salon: Salon) =>
  order.parts.find((p) => p.salonSlug === salon.slug)!;
const cancel = (id: string) =>
  ctx.http().patch(`/v1/client/shop/pickups/${id}`).set(anna).send({ status: 'cancelled' });
const change = (salon: Salon, id: string, status: string) =>
  ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/shop/orders/${id}/status`)
    .set(salon.owner.auth)
    .send({ status });
/** Who was told, as "type e-mail order", sorted. */
async function told() {
  const rows = await ctx.prisma.notification.findMany({ include: { user: true } });
  return rows
    .map((n) => [n.type, n.user.email, (n.data as { order: { id: string } }).order.id].join(' '))
    .sort();
}
const subscribe = async (user: SignedInUser, name: string) => {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
  await ctx
    .http()
    .post('/v1/me/push-subscriptions')
    .set(user.auth)
    .send({ endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } })
    .expect(204);
  return endpoint;
};
const switchOff = (salon: Salon) =>
  ctx
    .http()
    .put(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/staff-alert-settings`)
    .set(salon.owner.auth)
    .send({ version: 0, shopOrders: false })
    .expect(200);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  north = await openSalon(ctx, await signUp(ctx, 'north@example.com'), 'North');
  south = await openSalon(ctx, await signUp(ctx, 'south@example.com'), 'South');
  // Opened like any salon, then moved into North's company, with a seller of that company.
  branch = await openSalon(ctx, north.owner, 'Branch');
  await ctx.prisma.seller.delete({ where: { id: branch.sellerId } });
  branch.orgId = north.orgId;
  await ctx.prisma.location.update({
    where: { id: branch.locationId },
    data: { organizationId: branch.orgId },
  });
  branch.sellerId = (await verifiedSeller(ctx, branch.locationId, north.owner.userId)).id;
  comb = await createOffer(ctx, north, 'Comb', 3500);
  brush = await createOffer(ctx, branch, 'Brush', 2300);
  razor = await createOffer(ctx, south, 'Razor', 4100);
  anna = await clientLogin(ctx, ANNA);
});

it('tells only those who may open the orders of that location', async () => {
  const shop = { manageShop: true };
  await member('manager@example.com', { role: 'manager' });
  await member('shop@example.com', {
    role: 'staff',
    staffAccess: 'specialist_pro',
    permissionOverrides: shop,
  });
  await member('pro@example.com', { role: 'staff', staffAccess: 'specialist_pro' });
  await member('reception@example.com', { role: 'staff', staffAccess: 'reception' });
  await member('master@example.com', { role: 'staff', permissionOverrides: shop });
  await member('invited@example.com', { role: 'manager', status: 'invited' });
  await member('branch@example.com', { role: 'manager' }, branch);

  const order = await ordered([comb, north], [brush, branch], [razor, south]);
  const at = { north: partAt(order, north), branch: partAt(order, branch) };
  const news = [
    `${NEW} north@example.com ${at.north.id}`,
    `${NEW} manager@example.com ${at.north.id}`,
    `${NEW} shop@example.com ${at.north.id}`,
    `${NEW} north@example.com ${at.branch.id}`,
    `${NEW} branch@example.com ${at.branch.id}`,
    `${NEW} south@example.com ${partAt(order, south).id}`,
  ];
  expect(await told()).toEqual([...news].sort());

  await cancel(at.branch.id).expect(200);
  expect(await told()).toEqual(
    [
      ...news,
      `${CANCELLED} north@example.com ${at.branch.id}`,
      `${CANCELLED} branch@example.com ${at.branch.id}`,
    ].sort(),
  );
});

it('pushes the number and pickup time of its own part, in the language of the person', async () => {
  const north1 = await subscribe(north.owner, 'north');
  const south1 = await subscribe(south.owner, 'south');
  await ctx.prisma.user.update({ where: { id: south.owner.userId }, data: { locale: 'ru' } });
  await ctx.prisma.user.update({ where: { id: north.owner.userId }, data: { locale: 'pl' } });
  const order = await ordered([comb, north], [razor, south]);
  const texts = (salon: Salon) => {
    const { id, pickupAt } = partAt(order, salon);
    const { date, time } = instantToLocal(Date.parse(pickupAt!), 'Europe/Warsaw');
    return {
      number: '#' + id.slice(0, 8).toUpperCase(),
      when: `${date.slice(8)}.${date.slice(5, 7)} ${time}`,
      tag: 'shop.order:' + id,
    };
  };
  const [n, s] = [texts(north), texts(south)];
  await deliverPush(ctx);
  await deliverPush(ctx);
  const pl = { endpoint: north1, body: `${n.number} · Odbiór: ${n.when}`, tag: n.tag };
  const ru = { endpoint: south1, body: `${s.number} · Самовывоз: ${s.when}`, tag: s.tag };
  const sent = () =>
    [...ctx.push.sent].sort((a, b) =>
      a.endpoint < b.endpoint ? -1 : a.endpoint > b.endpoint ? 1 : 0,
    );
  expect(sent()).toEqual([
    { ...pl, title: 'Nowe zamówienie', url: '/pl/app/shop/orders' },
    { ...ru, title: 'Новый заказ', url: '/ru/app/shop/orders' },
  ]);
  ctx.push.clear();
  for (const part of order.parts) await cancel(part.id).expect(200);
  await deliverPush(ctx);
  expect(sent()).toEqual([
    { ...pl, title: 'Klient anulował zamówienie', url: '/pl/app/shop/orders' },
    { ...ru, title: 'Клиент отменил заказ', url: '/ru/app/shop/orders' },
  ]);
  // The feed knows no more than the push: not the client, the whole order or the other salon.
  const { body } = await ctx.http().get('/v1/me/notifications').set(south.owner.auth).expect(200);
  expect(body).toHaveLength(2);
  const text = JSON.stringify(body);
  for (const secret of [ANNA, order.id, partAt(order, north).id, 'North', 'Comb'])
    expect(text).not.toContain(secret);
  // A random id can hold the digits of the sum, so the sum is looked for outside the ids.
  expect(text.replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, 'id')).not.toContain('7600');
});

it('tells once per part, whatever is repeated or happens at the same moment', async () => {
  const place = await basket([
    [comb, north],
    [razor, south],
  ]);
  const replies = await Promise.all([place(), place()]);
  const { order } = replies.find((r) => r.status === 201)!.body as { order: ClientOrderResponse };
  await place().expect(201);
  const part = partAt(order, north);
  const news = [`${NEW} north@example.com ${part.id}`];
  news.push(`${NEW} south@example.com ${partAt(order, south).id}`);
  expect(await told()).toEqual(news);

  const twice = await Promise.all([cancel(part.id), cancel(part.id)]);
  expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
  await cancel(part.id).expect(409);
  expect(await told()).toEqual([`${CANCELLED} north@example.com ${part.id}`, ...news]);
});

it('says «client cancelled» only when the client was first', { timeout: 60_000 }, async () => {
  const cancelledAt = (id: string) =>
    ctx.prisma.notification.count({
      where: { type: CANCELLED, dedupeKey: { startsWith: `${CANCELLED}:${id}:` } },
    });
  await ctx.prisma.product.updateMany({ data: { stockQuantity: 50 } });
  for (let round = 0; round < 8; round++) {
    const part = partAt(await ordered([comb, north]), north);
    const bySalon = () => change(north, part.id, round % 4 < 2 ? 'delivered' : 'cancelled');
    const byClient = () => cancel(part.id);
    // Each gets its turn to start first.
    const answers = await Promise.all(
      round % 2 ? [byClient(), bySalon()] : [bySalon(), byClient()].reverse(),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await cancelledAt(part.id)).toBe(answers[0]!.status === 200 ? 1 : 0);
  }

  // Cancelled by the salon, or never collected: the client did nothing.
  const refused = partAt(await ordered([comb, north]), north);
  await change(north, refused.id, 'cancelled').expect(200);
  expect(await cancelledAt(refused.id)).toBe(0);
  const forgotten = partAt(await ordered([comb, north]), north);
  await ctx.prisma.shopOrder.update({
    where: { id: forgotten.id },
    data: { pickupAt: new Date('2020-01-01T10:00:00Z') },
  });
  expect(await ctx.app.get(ReservationsService).expireOverdue()).toBe(1);
  await cancel(forgotten.id).expect(409);
  expect(await cancelledAt(forgotten.id)).toBe(0);
});

it('a location that switched it off is told nothing; the others and the e-mail are not touched', async () => {
  await switchOff(north);
  const order = await ordered([comb, north], [brush, branch]);
  for (const part of order.parts) await cancel(part.id).expect(200);
  const { id } = partAt(order, branch);
  expect(await told()).toEqual([
    `${CANCELLED} north@example.com ${id}`,
    `${NEW} north@example.com ${id}`,
  ]);
  expect(
    await ctx.prisma.shopOrderMail.count({ where: { orderId: partAt(order, north).id } }),
  ).toBeGreaterThan(0);
});

it('a push that fails leaves the order alone and is tried again', async () => {
  const phone = await subscribe(north.owner, 'phone');
  ctx.push.failing.add(phone);
  const part = partAt(await ordered([comb, north]), north);
  await deliverPush(ctx);
  expect(ctx.push.sent).toEqual([]);
  expect(await ctx.prisma.shopOrder.findUnique({ where: { id: part.id } })).toMatchObject({
    status: 'new',
  });
  ctx.push.failing.clear();
  await deliverPush(ctx);
  await deliverPush(ctx);
  expect(ctx.push.sent).toHaveLength(1);

  // Tried again after the client cancelled, «new order» would hide the cancellation.
  const late = partAt(await ordered([comb, north]), north);
  ctx.push.clear();
  ctx.push.failing.add(phone);
  await deliverPush(ctx);
  await cancel(late.id).expect(200);
  ctx.push.failing.clear();
  await deliverPush(ctx);
  expect(ctx.push.sent.map((p) => p.title)).toEqual(['Klient anulował zamówienie']);
});

it('orders from the salon’s own shop are told about the same way, by courier too', async () => {
  const items = [{ productId: comb.marketOfferId, quantity: 1 }];
  const pickupAt = (await pickupSlots(ctx, north)).at(-1);
  const { body } = await ctx
    .http()
    .post(`/v1/client/locations/${north.slug}/shop/pickups`)
    .set(anna)
    .send({ locale: 'pl', pickupAt, items })
    .expect(201);
  await cancel(body.id).expect(200);
  expect(await told()).toEqual([
    `${CANCELLED} north@example.com ${body.id}`,
    `${NEW} north@example.com ${body.id}`,
  ]);

  await ctx.prisma.location.update({
    where: { id: north.locationId },
    data: { shopFulfillment: ['shipping'], shippingPriceGrosze: 1000 },
  });
  await ctx
    .http()
    .post(`/v1/client/locations/${north.slug}/shop/orders`)
    .set(anna)
    .send({
      locale: 'pl',
      name: 'Anna Nowak',
      phone: '+48600100200',
      street: 'Prosta 1',
      city: 'Warszawa',
      postalCode: '00-001',
      country: 'PL',
      items,
    })
    .expect(201);
  await subscribe(north.owner, 'courier');
  await deliverPush(ctx);
  expect(ctx.push.sent.map((p) => p.body)).toContainEqual(
    expect.stringMatching(/^#[0-9A-F]{8} · Wysyłka$/),
  );
});

it('separates orders for a manager in two companies and suppresses cancelled news before delivery', async () => {
  const manager = await member('both@example.com', { role: 'manager' });
  await ctx.prisma.membership.create({
    data: {
      userId: manager.userId,
      organizationId: south.orgId,
      role: 'manager',
      locations: { create: { locationId: south.locationId } },
    },
  });
  await subscribe(manager, 'both');
  const order = await ordered([comb, north], [razor, south]);
  const n = partAt(order, north);
  const s = partAt(order, south);
  await change(south, n.id, 'cancelled').expect(404);
  expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({
    status: 'new',
  });
  await cancel(n.id).expect(200);
  await deliverPush(ctx);
  expect(ctx.push.sent).toHaveLength(2);
  expect(ctx.push.sent).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: 'Klient anulował zamówienie', tag: 'shop.order:' + n.id }),
      expect.objectContaining({ title: 'Nowe zamówienie', tag: 'shop.order:' + s.id }),
    ]),
  );
});
