import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { registeredResponseSchema } from '../src/common/openapi';
import type {
  ClientOrderResponse,
  MarketBasketResponse,
  PlacedMarketOrderResponse,
} from '../src/shop/market-basket.schemas';
import { ReservationsService } from '../src/shop/reservations.service';
import { ShippingMail } from '../src/shop/shipping-mail';
import { ShippingService } from '../src/shop/shipping.service';
import { suspendMarket } from './country-fixture';
import { createTestApp, expectError, resetState, signUp, type TestContext } from './helpers';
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

/** Task A21: one client order from the confirmed Market basket, a part per seller and salon. */
const ANNA = 'anna.order@example.com';
const EWA = 'ewa.order@example.com';
const BASKET = '/v1/client/market/basket';
const ORDERS = '/v1/client/market/orders';

let ctx: TestContext;
let anna: Auth;
let north: Salon;
let south: Salon;
let comb: Offer;
let brush: Offer;

function expectShape(name: string, body: unknown): void {
  const result = registeredResponseSchema(name).safeParse(body);
  expect(result.error?.issues ?? [], `response does not match ${name}`).toEqual([]);
}
async function basketOf(auth = anna): Promise<MarketBasketResponse> {
  return (await ctx.http().get(BASKET).set(auth).expect(200)).body;
}
async function add({ marketOfferId }: Offer, quantity = 1, auth = anna) {
  const { revision } = await basketOf(auth);
  await ctx
    .http()
    .put(`${BASKET}/items/${marketOfferId}`)
    .set(auth)
    .send({ quantity, revision })
    .expect(200);
}
async function choose(salon: Salon, auth = anna) {
  const { revision } = await basketOf(auth);
  const pickupAt = (await pickupSlots(ctx, salon)).at(-1)!;
  await ctx
    .http()
    .put(`${BASKET}/pickups/${salon.slug}`)
    .set(auth)
    .send({ revision, pickupAt })
    .expect(200);
  return pickupAt;
}
/** Confirms what is in the basket and returns the agreed version. */
async function confirm(auth = anna): Promise<string> {
  const version = (await basketOf(auth)).calculation!.version;
  await ctx.http().post(`${BASKET}/confirm`).set(auth).send({ version }).expect(200);
  return version;
}
const place = (version: string, auth = anna, key: string = randomUUID()) =>
  ctx.http().post(ORDERS).set(auth).set('Idempotency-Key', key).send({ version });
/** Two combs at North and one brush at South, confirmed. */
async function ready() {
  await add(comb, 2);
  await add(brush);
  await choose(north);
  await choose(south);
  return confirm();
}
async function ordered(): Promise<PlacedMarketOrderResponse> {
  return (await place(await ready()).expect(201)).body;
}
const partAt = (order: ClientOrderResponse, salon: Salon) =>
  order.parts.find((p) => p.salonSlug === salon.slug)!;
const salonOrders = (salon: Salon, viewer = salon) =>
  ctx
    .http()
    .get(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/shop/orders`)
    .set(viewer.owner.auth);
const change = (salon: Salon, id: string, status: string, viewer = salon) =>
  ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/shop/orders/${id}/status`)
    .set(viewer.owner.auth)
    .send({ status });
function expectRefused(res: { status: number; body: Record<string, unknown> }, code: string) {
  expect(res.status).toBe(409);
  expectError(res.body, code);
  expectShape('MarketBasketConflict', res.body);
  return res.body.basket as MarketBasketResponse;
}
async function expectNothingOrdered() {
  expect(await ctx.prisma.clientOrder.count()).toBe(0);
  expect(await ctx.prisma.shopOrder.count()).toBe(0);
  expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
  expect(await ctx.prisma.$queryRaw`SELECT * FROM stock_hold`).toEqual([]);
}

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
  comb = await createOffer(ctx, north, 'Comb', 3500);
  brush = await createOffer(ctx, south, 'Brush', 2300);
  anna = await clientLogin(ctx, ANNA);
});

describe('one order of several salons', () => {
  it('has a pickup part per salon, paid there, holds the pieces and empties the basket', async () => {
    const version = await ready();
    const agreed = await basketOf();
    const { body } = await place(version).expect(201);
    expectShape('PlacedMarketOrder', body);
    const { order, basket } = body as PlacedMarketOrderResponse;
    expect(order).toMatchObject({
      currency: 'PLN',
      totalGrosze: agreed.totalGrosze,
      toPayGrosze: agreed.totalGrosze,
    });
    expect(order.parts).toHaveLength(2);
    for (const [salon, totalGrosze, item] of [
      [north, 7000, { name: 'Comb', quantity: 2, unitPriceGrosze: 3500 }],
      [south, 2300, { name: 'Brush', quantity: 1, unitPriceGrosze: 2300 }],
    ] as const)
      expect(partAt(order, salon)).toMatchObject({
        status: 'new',
        paymentMethod: 'at_salon',
        shippingGrosze: 0,
        totalGrosze,
        country: 'PL',
        originCountry: 'PL',
        destinationCountry: 'PL',
        pickupAt: agreed.parts.find((p) => p.salon.slug === salon.slug)!.pickup.at,
        items: [item],
      });
    expect(new Set([order.id, ...order.parts.map((p) => p.id)]).size).toBe(3);
    expect(basket).toMatchObject({ parts: [], unavailable: [], calculation: null });
    expect(basket.revision).toBeGreaterThan(agreed.revision);
    expect(await ctx.prisma.marketBasketPickup.count()).toBe(0);

    const held = await ctx.prisma.$queryRaw`SELECT product_id, quantity FROM stock_hold`;
    expect(held).toHaveLength(2);
    expect(held).toEqual(
      expect.arrayContaining([
        { product_id: comb.id, quantity: 2 },
        { product_id: brush.id, quantity: 1 },
      ]),
    );
    expect(await ctx.prisma.productSale.count()).toBe(0);
    const rows = await ctx.prisma.shopOrder.findMany({ include: { items: true } });
    for (const row of rows) {
      const { sellerId } = row.locationId === north.locationId ? north : south;
      expect(row).toMatchObject({ source: 'market', sellerId, items: [{ sellerId }] });
    }

    const list = await ctx.http().get(ORDERS).set(anna).expect(200);
    expectShape('ClientOrders', list.body);
    expect(list.body.orders).toEqual([order]);
  });

  it('confirms once to the client and tells each salon only about its own part', async () => {
    const { order } = await ordered();
    ctx.mail.clear();
    await ctx.app.get(ShippingMail).flush();
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.sent).toHaveLength(3);
    const { text } = ctx.mail.lastTo(ANNA)!;
    expect(text).toContain('North Centrum');
    expect(text).toContain('South Centrum');
    const links = text.match(/http\S+/g)!;
    expect(links).toHaveLength(2);
    const seen = [];
    for (const link of links) {
      const { body } = await ctx.http().get(new URL(link).pathname).expect(200);
      expectShape('ShippingOrder', body);
      expect(body).toMatchObject({ email: null });
      seen.push(body.id);
    }
    expect(seen.sort()).toEqual(order.parts.map((p) => p.id).sort());
    for (const [salon, other] of [
      [north, south],
      [south, north],
    ] as const) {
      const mail = ctx.mail.lastTo(salon.owner.email)!;
      expect(mail.text).toContain(partAt(order, salon).id);
      expect(mail.text).not.toContain(partAt(order, other).id);
      expect(mail.text).not.toContain(order.id);
      expect(mail.text).not.toContain(ANNA);
    }
  });

  it('splits two sellers in one salon into two parts', async () => {
    const guest = await createOffer(ctx, north, 'Razor', 4100);
    const other = await verifiedSeller(ctx, north.locationId, north.owner.userId);
    await ctx.prisma.seller.update({ where: { id: other.id }, data: { name: 'Chair rental' } });
    await ctx.prisma.sellerOffer.update({
      where: { legacyProductId: guest.id },
      data: { sellerId: other.id },
    });
    await add(comb);
    await add(guest);
    const pickupAt = await choose(north);
    const { body } = await place(await confirm()).expect(201);
    const { parts, totalGrosze } = body.order as ClientOrderResponse;
    expect(totalGrosze).toBe(7600);
    expect(parts.map((p) => [p.seller, p.totalGrosze, p.pickupAt]).sort()).toEqual([
      ['Chair rental', 4100, pickupAt],
      ['North Centrum', 3500, pickupAt],
    ]);
    expect((await salonOrders(north).expect(200)).body.orders).toHaveLength(2);
  });

  it('leaves what cannot be ordered in the basket, with its pickup time', async () => {
    await ready();
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 1 } });
    const { body } = await place(await confirm()).expect(201);
    expect(body.order).toMatchObject({ totalGrosze: 2300, parts: [{ salonSlug: south.slug }] });
    expect(body.basket.unavailable).toMatchObject([{ name: 'Comb', reason: 'not_enough_stock' }]);
    const pickups = await ctx.prisma.marketBasketPickup.findMany();
    expect(pickups.map((p) => p.locationId)).toEqual([north.locationId]);
  });
});

describe('only what the client confirmed', () => {
  it('needs the confirmed version of the caller’s own basket', async () => {
    expectRefused(await place(randomUUID()), 'BASKET_CHANGED');
    await add(comb);
    await choose(north);
    const { calculation } = await basketOf();
    const { version } = calculation!;
    expectRefused(await place(version), 'BASKET_NOT_CONFIRMED');
    await confirm();
    expectRefused(await place(randomUUID()), 'BASKET_CHANGED');
    expectRefused(await place(version, await clientLogin(ctx, EWA)), 'BASKET_CHANGED');
    await ctx.http().post(ORDERS).set(anna).send({ version }).expect(400);
    await place(version, anna, 'short').expect(400);
    for (const extra of [{ priceGrosze: 1 }, { personId: randomUUID() }])
      await ctx
        .http()
        .post(ORDERS)
        .set(anna)
        .set('Idempotency-Key', randomUUID())
        .send({ version, ...extra })
        .expect(400);
    await expectNothingOrdered();
  });

  const product = (data: object) => () =>
    ctx.prisma.product.update({ where: { id: comb.id }, data });
  const salon = (data: object) => () =>
    ctx.prisma.location.update({ where: { id: north.locationId }, data });
  it.each([
    ['price', product({ priceGrosze: 3600 })],
    ['lower price', product({ priceGrosze: 3400 })],
    ['stock', product({ stockQuantity: 1 })],
    ['variant at the same price', product({ variantLabel: 'Large' })],
    [
      'catalogue product at the same price',
      async () => {
        const card = await ctx.prisma.catalogProduct.create({
          data: { name: 'Scissors', category: 'tools' },
        });
        await ctx
          .http()
          .patch(
            `/v1/organizations/${north.orgId}/locations/${north.locationId}/products/${comb.id}`,
          )
          .set(north.owner.auth)
          .send({ name: card.name, catalogProductId: card.id })
          .expect(200);
      },
    ],
    ['offer', product({ inMarketplace: false })],
    ['product', () => ctx.prisma.product.delete({ where: { id: comb.id } })],
    [
      'seller',
      () =>
        ctx.prisma.seller.update({ where: { id: north.sellerId }, data: { status: 'blocked' } }),
    ],
    ['shop', salon({ shopPaused: true })],
    ['pickup point', salon({ addressLine: 'Nowa 1' })],
    [
      'opening hours',
      () => ctx.prisma.workingHours.deleteMany({ where: { staffId: north.staffId } }),
    ],
    [
      'confirmation time',
      () => ctx.prisma.marketBasket.updateMany({ data: { expiresAt: new Date() } }),
    ],
    [
      'country of the client',
      async () => {
        const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({
          where: { email: ANNA },
        });
        await ctx.prisma.clientMarket.create({ data: { personId, country: 'LV' } });
      },
    ],
    ['Market', () => suspendMarket(ctx)],
  ])('refuses everything with the fresh basket after a change of %s', async (_, edit) => {
    const version = await ready();
    await edit();
    const fresh = expectRefused(await place(version), 'BASKET_CHANGED');
    expect(fresh.calculation).toMatchObject({ confirmed: false });
    expect(fresh.calculation!.version).not.toBe(version);
    await expectNothingOrdered();
    // The basket sent with the refusal is the current one.
    expect(await basketOf()).toEqual(fresh);
    expect(await ctx.prisma.marketBasketItem.count()).toBe(2);
  });
});

describe('repeats, races and failures', () => {
  it('one key makes one order, also at the same moment and long afterwards', async () => {
    const version = await ready();
    const key = randomUUID();
    const sent = await Promise.all([1, 2, 3].map(() => place(version, anna, key)));
    expect(sent.map((r) => r.status)).toEqual([201, 201, 201]);
    for (const { body } of sent) expect(body).toEqual(sent[0]!.body);
    // Unlike the cached answers of other requests, the key does not expire.
    await ctx.prisma.idempotencyKey.deleteMany();
    await add(comb);
    const late = (await place(version, anna, key).expect(201)).body;
    expect(late.order).toEqual(sent[0]!.body.order);
    expect(late.basket.totalGrosze).toBe(3500);
    expect(await ctx.prisma.clientOrder.count()).toBe(1);
    expect(await ctx.prisma.shopOrder.count()).toBe(2);
    expect(await ctx.prisma.shopOrderMail.count()).toBe(3);

    expectError((await place(randomUUID(), anna, key).expect(422)).body, 'IDEMPOTENCY_KEY_REUSED');
    expectRefused(await place(version), 'BASKET_CHANGED');
    // Another client may happen to send the same key.
    const ewa = await clientLogin(ctx, EWA);
    expectRefused(await place(version, ewa, key), 'BASKET_CHANGED');
  });

  it('two keys at the same moment order one basket once', async () => {
    const version = await ready();
    const sent = await Promise.all([place(version), place(version)]);
    expect(sent.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ctx.prisma.shopOrder.count()).toBe(2);
  });

  it(
    'two clients racing for the last pieces never oversell and never deadlock',
    { timeout: 30_000 },
    async () => {
      const ewa = await clientLogin(ctx, EWA);
      for (let round = 0; round < 6; round++) {
        await ctx.prisma.clientOrder.deleteMany();
        await ctx.prisma.shopOrder.deleteMany();
        await ctx.prisma.marketBasket.deleteMany();
        await ctx.prisma.product.updateMany({ data: { stockQuantity: 1 } });
        // The same two offers, put into the baskets in the opposite order.
        for (const [auth, offers] of [
          [anna, [comb, brush]],
          [ewa, [brush, comb]],
        ] as const) {
          for (const o of offers) await add(o, 1, auth);
          await choose(north, auth);
          await choose(south, auth);
        }
        const versions = [await confirm(anna), await confirm(ewa)] as const;
        const sent = await Promise.all([place(versions[0], anna), place(versions[1], ewa)]);
        expect(sent.map((r) => r.status).sort()).toEqual([201, 409]);
        const lost = expectRefused(
          sent.find((r) => r.status === 409)!,
          'BASKET_CHANGED',
        );
        expect(lost.unavailable.map((u) => u.reason)).toEqual(['sold_out', 'sold_out']);
        expect(await ctx.prisma.clientOrder.count()).toBe(1);
        expect(await ctx.prisma.shopOrder.count()).toBe(2);
        expect(await ctx.prisma.$queryRaw`SELECT * FROM stock_hold`).toHaveLength(2);
        ctx.app.get(RateLimiterService).reset();
      }
    },
  );

  it.each(['Market', 'till'])(
    'only the %s gets the last piece when it locks first',
    { timeout: 15_000 },
    async (first) => {
      await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 1 } });
      await add(comb);
      await choose(north);
      const version = await confirm();
      const market = place(version);
      const till = ctx
        .http()
        .post(`/v1/organizations/${north.orgId}/locations/${north.locationId}/counter-sales`)
        .set(north.owner.auth)
        .set('Idempotency-Key', randomUUID())
        .send({
          items: [{ productId: comb.id, quantity: 1, unitPriceGrosze: 3500, available: 1 }],
          paymentMethod: 'cash',
        });

      // Queue both requests before releasing the product so the till already has its snapshot.
      const waiting = async (count: number) => {
        await expect
          .poll(
            () => ctx.prisma.$queryRaw<unknown[]>`
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query ILIKE '%FROM product%FOR UPDATE%'`,
            { timeout: 3000 },
          )
          .toHaveLength(count);
      };
      const marketFirst = first === 'Market';
      const pending = await ctx.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM product WHERE id = ${comb.id}::uuid FOR UPDATE`;
          const one = (marketFirst ? market : till).then((r) => r);
          await waiting(1);
          const two = (marketFirst ? till : market).then((r) => r);
          await waiting(2);
          return [one, two] as const;
        },
        { timeout: 10_000 },
      );
      const [winner, loser] = await Promise.all(pending);
      expect([winner.status, loser.status]).toEqual([201, 409]);
      if (marketFirst) expectError(loser.body, 'STOCK_CHANGED');
      else expectRefused(loser, 'BASKET_CHANGED');
      expect(await ctx.prisma.productSale.count()).toBe(marketFirst ? 0 : 1);
      expect(await ctx.prisma.shopOrder.count()).toBe(marketFirst ? 1 : 0);
      const product = await ctx.prisma.product.findUniqueOrThrow({ where: { id: comb.id } });
      expect(product.stockQuantity).toBe(marketFirst ? 1 : 0);
      expect(await ctx.prisma.$queryRaw`SELECT product_id, quantity FROM stock_hold`).toEqual(
        marketFirst ? [{ product_id: comb.id, quantity: 1 }] : [],
      );
    },
  );

  it('shares the last piece with an order made the old way', async () => {
    await ctx.prisma.product.updateMany({ data: { stockQuantity: 1 } });
    await add(comb);
    await add(brush);
    const pickupAt = await choose(north);
    await choose(south);
    const version = await confirm();
    const ewa = await clientLogin(ctx, EWA);
    const [mine, single] = await Promise.all([
      place(version),
      ctx
        .http()
        .post(`/v1/client/locations/${north.slug}/shop/pickups`)
        .set(ewa)
        .send({
          locale: 'pl',
          pickupAt,
          items: [{ productId: comb.marketOfferId, quantity: 1 }],
        }),
    ]);
    expect([mine.status, single.status].sort()).toEqual([201, 409]);
    // All parts of the losing basket are refused, not only the one that ran out.
    expect(await ctx.prisma.shopOrder.count()).toBe(mine.status === 201 ? 2 : 1);
  });

  it('a failure in the last part leaves no order, mail or hold, and the same key works again', async () => {
    const version = await ready();
    const before = await basketOf();
    const key = randomUUID();
    const shipping = ctx.app.get(ShippingService);
    const insert = shipping.insert.bind(shipping);
    let calls = 0;
    const spy = vi.spyOn(shipping, 'insert').mockImplementation(async (...args) => {
      const row = await insert(...args);
      if (++calls === 2) throw new Error('disk full');
      return row;
    });
    try {
      await place(version, anna, key).expect(500);
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBe(2);
    await expectNothingOrdered();
    expect(await basketOf()).toEqual(before);
    await place(version, anna, key).expect(201);
  });
});

describe('who sees what', () => {
  it('a salon sees and changes only its own part, and nothing about the rest', async () => {
    const { order } = await ordered();
    const mine = partAt(order, north);
    const other = partAt(order, south);
    const { body } = await salonOrders(north).expect(200);
    expectShape('ShippingOrders', body);
    expect(body.orders).toHaveLength(1);
    const accepted = await change(north, mine.id, 'accepted').expect(200);
    expectShape('ShippingOrder', accepted.body);
    for (const part of [body.orders[0], accepted.body]) {
      expect(part).toMatchObject({
        id: mine.id,
        locationId: north.locationId,
        salonName: 'North Centrum',
        shippingGrosze: 0,
        totalGrosze: 7000,
        items: [{ productId: comb.id, name: 'Comb', quantity: 2, unitPriceGrosze: 3500 }],
      });
      const text = JSON.stringify(part);
      expect(text).not.toContain(order.id);
      expect(text).not.toContain(other.id);
      expect(text).not.toMatch(/South|Brush/);
    }
    await salonOrders(south, north).expect(404);
    await change(south, other.id, 'cancelled', north).expect(404);
    // Neither the other part nor the whole order can be reached through the own salon.
    for (const id of [other.id, order.id]) await change(north, id, 'cancelled').expect(404);
    const [now] = (await ctx.http().get(ORDERS).set(anna).expect(200)).body.orders;
    expect([partAt(now, north).status, partAt(now, south).status]).toEqual(['accepted', 'new']);
  });

  it('a client sees only their own orders', async () => {
    const { order } = await ordered();
    const ewa = await clientLogin(ctx, EWA);
    const { body } = await ctx.http().get(ORDERS).set(ewa).expect(200);
    expect(body).toEqual({ orders: [] });
    for (const id of [order.id, order.parts[0]!.id])
      await ctx
        .http()
        .patch(`/v1/client/shop/pickups/${id}`)
        .set(ewa)
        .send({ status: 'cancelled' })
        .expect(404);
    await ctx.http().get(ORDERS).expect(401);
  });
});

describe('today’s screens', () => {
  it('list the parts as ordinary orders, hand one over as a sale and expire the other', async () => {
    const { order } = await ordered();
    const old = await ctx.http().get('/v1/client/shop/orders').set(anna).expect(200);
    expectShape('ShippingOrders', old.body);
    expect(old.body.orders).toHaveLength(2);
    const mine = partAt(order, north);
    await change(north, mine.id, 'delivered').expect(200);
    const sale = await ctx.prisma.productSale.findFirstOrThrow({ include: { orderItem: true } });
    expect(sale).toMatchObject({
      locationId: north.locationId,
      quantity: 2,
      unitPriceGrosze: 3500,
      orderItem: { orderId: mine.id, saleId: sale.id },
    });
    expect(await ctx.prisma.productSale.count()).toBe(1);
    const stock = await ctx.prisma.product.findUniqueOrThrow({ where: { id: comb.id } });
    expect(stock.stockQuantity).toBe(3);

    await ctx.prisma.shopOrder.updateMany({
      where: { id: partAt(order, south).id },
      data: { pickupAt: new Date('2020-01-01T10:00:00Z') },
    });
    await ctx.app.get(ReservationsService).expireOverdue();
    const [now] = (await ctx.http().get(ORDERS).set(anna).expect(200)).body.orders;
    expect([partAt(now, north).status, partAt(now, south).status]).toEqual([
      'delivered',
      'cancelled',
    ]);
    // What was ordered does not change with the statuses.
    expect(now.totalGrosze).toBe(9300);
  });

  it('an order of one salon made the old way is an order with one part', async () => {
    const pickupAt = (await pickupSlots(ctx, north)).at(-1);
    const { body: single } = await ctx
      .http()
      .post(`/v1/client/locations/${north.slug}/shop/pickups`)
      .set(anna)
      .send({ locale: 'pl', pickupAt, items: [{ productId: comb.marketOfferId, quantity: 1 }] })
      .expect(201);
    expectShape('ShippingOrder', single);
    const { body } = await ctx.http().get(ORDERS).set(anna).expect(200);
    expectShape('ClientOrders', body);
    expect(body.orders).toMatchObject([
      { id: single.id, totalGrosze: 3500, parts: [{ id: single.id, seller: 'North Centrum' }] },
    ]);
  });
});

/** Task A22: every part is held, cancelled, collected and paid on its own. */
describe('one part at a time', () => {
  const edit = (id: string, body: object, auth = anna) =>
    ctx.http().patch(`/v1/client/shop/pickups/${id}`).set(auth).send(body);
  const cancel = (id: string) => edit(id, { status: 'cancelled' });
  const mine = async (): Promise<ClientOrderResponse> =>
    (await ctx.http().get(ORDERS).set(anna).expect(200)).body.orders[0];
  const holds = async () =>
    Object.fromEntries(
      (
        await ctx.prisma.$queryRaw<{ product_id: string; quantity: number }[]>`
          SELECT product_id, quantity FROM stock_hold`
      ).map((h) => [h.product_id, h.quantity]),
    );
  const stockOf = async ({ id }: Offer) =>
    (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
  const rowOf = ({ id }: { id: string }) =>
    ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });

  it.each([
    ['client', (id: string) => cancel(id)],
    ['salon', (id: string) => change(north, id, 'cancelled')],
  ])('cancelled by the %s: frees only its own pieces, once', async (_, by) => {
    // All combs are Anna's until she or the salon gives them up.
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 2 } });
    const { order } = await ordered();
    const part = partAt(order, north);
    const other = await rowOf(partAt(order, south));
    await ctx.app.get(ShippingMail).flush();
    ctx.mail.clear();

    const twice = await Promise.all([by(part.id), by(part.id)]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(twice.find((r) => r.status === 409)!.body, 'INVALID_ORDER_STATUS');
    await by(part.id).expect(409);
    await change(north, part.id, 'delivered').expect(409);

    expect(await holds()).toEqual({ [brush.id]: 1 });
    expect(await rowOf(other)).toEqual(other);
    expect(await stockOf(comb)).toBe(2);
    expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(0);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    const now = await mine();
    expect(now).toMatchObject({ totalGrosze: 9300, toPayGrosze: 2300 });
    expect(partAt(now, north)).toMatchObject({ status: 'cancelled', totalGrosze: 7000 });
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.sent.map((m) => m.to)).toEqual([ANNA]);
    expect(ctx.mail.sent[0]!.text).toContain('North Centrum');
    expect(ctx.mail.sent[0]!.text).not.toContain('South');

    // The freed pieces can be ordered again.
    const ewa = await clientLogin(ctx, EWA);
    await add(comb, 2, ewa);
    await choose(north, ewa);
    await place(await confirm(ewa), ewa).expect(201);
    expect(await holds()).toEqual({ [comb.id]: 2, [brush.id]: 1 });

    await cancel(other.id).expect(200);
    expect(await mine()).toMatchObject({ totalGrosze: 9300, toPayGrosze: 0 });
  });

  it('is paid when handed over, once, as a sale of its salon only', async () => {
    const { order } = await ordered();
    const part = partAt(order, north);
    const other = await rowOf(partAt(order, south));
    const twice = await Promise.all([1, 2].map(() => change(north, part.id, 'delivered')));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      { locationId: north.locationId, productId: comb.id, quantity: 2, unitPriceGrosze: 3500 },
    ]);
    expect(await stockOf(comb)).toBe(3);
    expect(await stockOf(brush)).toBe(5);
    expect(await holds()).toEqual({ [brush.id]: 1 });
    expect(await rowOf(other)).toEqual(other);
    expect(await mine()).toMatchObject({ totalGrosze: 9300, toPayGrosze: 2300 });
    await cancel(part.id).expect(409);
    await change(south, other.id, 'accepted').expect(200);
    expect((await mine()).toPayGrosze).toBe(2300);
    await change(south, other.id, 'delivered').expect(200);
    expect(await mine()).toMatchObject({ totalGrosze: 9300, toPayGrosze: 0 });
  });

  it('a hand-over that cannot be sold changes nothing and can still be cancelled', async () => {
    const { order } = await ordered();
    const part = partAt(order, north);
    const before = await rowOf(part);
    // A recount found fewer pieces than this part needs.
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 1 } });
    expectError((await change(north, part.id, 'delivered').expect(409)).body, 'OUT_OF_STOCK');
    expect(await rowOf(part)).toEqual(before);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(await holds()).toEqual({ [comb.id]: 2, [brush.id]: 1 });
    // The other salon does not depend on it.
    await change(south, partAt(order, south).id, 'delivered').expect(200);
    await cancel(part.id).expect(200);
    expect(await holds()).toEqual({});
  });

  it(
    'ends one way when hand-over, cancellations and expiry meet',
    { timeout: 30_000 },
    async () => {
      const overdue = new Date('2020-01-01T10:00:00Z');
      for (let round = 0; round < 8; round++) {
        ctx.app.get(RateLimiterService).reset();
        await ctx.prisma.productSale.deleteMany();
        await ctx.prisma.product.updateMany({ data: { stockQuantity: 5 } });
        const { order } = await ordered();
        const part = partAt(order, north);
        const other = await rowOf(partAt(order, south));
        const expiring = round % 2 === 1;
        if (expiring)
          await ctx.prisma.shopOrder.update({
            where: { id: part.id },
            data: { pickupAt: overdue },
          });
        const attempts = [
          () => change(north, part.id, 'delivered').then((r) => r.status === 200),
          () => change(north, part.id, 'cancelled').then((r) => r.status === 200),
          expiring
            ? () =>
                ctx.app
                  .get(ReservationsService)
                  .expireOverdue()
                  .then((count) => count === 1)
            : () => cancel(part.id).then((r) => r.status === 200),
        ];
        // Each gets its turn to start first.
        const from = round % attempts.length;
        const won = await Promise.all(
          [...attempts.slice(from), ...attempts.slice(0, from)].map((attempt) => attempt()),
        );
        expect(won.filter(Boolean)).toHaveLength(1);
        const { status, deliveredAt, cancelledAt } = await rowOf(part);
        const sold = status === 'delivered';
        expect(sold || status === 'cancelled').toBe(true);
        expect([!!deliveredAt, !!cancelledAt]).toEqual([sold, !sold]);
        expect(await ctx.prisma.productSale.count()).toBe(sold ? 1 : 0);
        expect(await stockOf(comb)).toBe(sold ? 3 : 5);
        expect(await holds()).toEqual({ [brush.id]: 1 });
        expect(await rowOf(other)).toEqual(other);
        await cancel(other.id).expect(200);
      }
    },
  );

  it('not collected: expires by its own time and the days of its own salon', async () => {
    const { order } = await ordered();
    const [part, other] = [partAt(order, north), partAt(order, south)];
    // Both were due three days ago; North keeps pickups for two days, South for fourteen.
    await ctx.prisma.shopOrder.updateMany({
      data: { pickupAt: new Date(Date.now() - 3 * 86_400_000) },
    });
    await ctx.prisma.location.update({
      where: { id: north.locationId },
      data: { shopReservationDays: 2 },
    });
    const kept = await rowOf(other);
    const expire = () => ctx.app.get(ReservationsService).expireOverdue();
    expect(await expire()).toBe(1);
    expect(await expire()).toBe(0);
    expect(await holds()).toEqual({ [brush.id]: 1 });
    expect(await rowOf(other)).toEqual(kept);
    await change(north, part.id, 'delivered').expect(409);
    expect(await mine()).toMatchObject({ totalGrosze: 9300, toPayGrosze: 2300 });
    await change(south, other.id, 'delivered').expect(200);
    expect(await ctx.prisma.productSale.count()).toBe(1);
  });

  it('a new pickup time moves only that part', async () => {
    const { order } = await ordered();
    const part = partAt(order, north);
    const pickupAt = (await pickupSlots(ctx, north))[0]!;
    expect(pickupAt).not.toBe(part.pickupAt);
    await edit(part.id, { pickupAt }).expect(200);
    const now = await mine();
    expect(partAt(now, north).pickupAt).toBe(pickupAt);
    expect(partAt(now, south)).toEqual(partAt(order, south));
    expect(await holds()).toEqual({ [comb.id]: 2, [brush.id]: 1 });
  });
});

it('the migration carries existing orders over without changing anything in them, twice', async () => {
  const sql = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261225070000_client_order/migration.sql'),
    'utf8',
  );
  const backfill = sql.slice(sql.indexOf('INSERT INTO client_order'));
  const run = async () => {
    for (const statement of backfill.split(';').map((s) => s.trim()))
      if (statement) await ctx.prisma.$executeRawUnsafe(statement);
  };
  // Orders of today's kinds: signed-in and guest pickups, one of them collected, and a courier one.
  const db = ctx.prisma;
  await db.location.update({
    where: { id: north.locationId },
    data: { shopFulfillment: ['pickup_at_salon', 'shipping'] },
  });
  const pickupAt = (await pickupSlots(ctx, north)).at(-1);
  const items = [{ productId: comb.marketOfferId, quantity: 1 }];
  const url = `/v1/client/locations/${north.slug}/shop`;
  const collected = await ctx
    .http()
    .post(`${url}/pickups`)
    .set(anna)
    .send({ locale: 'pl', pickupAt, items })
    .expect(201);
  await change(north, collected.body.id, 'delivered').expect(200);
  await ctx
    .http()
    .post(`${url}/orders`)
    .set(anna)
    .send({
      locale: 'pl',
      name: 'Anna',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      items,
    })
    .expect(201);
  const guestUrl = `/v1/public/locations/${north.slug}/shop`;
  await ctx.http().post(`${guestUrl}/orders/code`).send({ email: EWA }).expect(202);
  const code = ctx.mail.lastTo(EWA)?.text.match(/\b\d{6}\b/)?.[0];
  await ctx
    .http()
    .post(`${guestUrl}/pickups`)
    .send({ locale: 'pl', pickupAt, items, email: EWA, code })
    .expect(201);
  // Two sellers in one old order: nobody can tell whose it is.
  const mixed = await db.shopOrderItem.findFirstOrThrow({ where: { order: { email: EWA } } });
  await db.shopOrderItem.create({
    data: {
      orderId: mixed.orderId,
      sellerId: south.sellerId,
      name: 'Other',
      quantity: 1,
      unitPriceGrosze: 0,
    },
  });

  // As the previous version left them.
  await db.shopOrder.updateMany({ data: { clientOrderId: null, sellerId: null } });
  await db.clientOrder.deleteMany();
  const links = (await db.shopOrderMail.findMany())
    .flatMap((m) => m.text.match(/http\S+/g) ?? [])
    .map((link) => new URL(link).pathname);
  const snapshot = async () => ({
    orders: await db.$queryRaw`SELECT to_jsonb(o) - 'client_order_id' - 'seller_id' AS row
      FROM shop_order o ORDER BY id`,
    items: await db.shopOrderItem.findMany({ orderBy: { id: 'asc' } }),
    sales: await db.productSale.findMany(),
    mails: await db.shopOrderMail.findMany({ orderBy: { id: 'asc' } }),
    products: await db.product.findMany({ orderBy: { id: 'asc' } }),
    holds: await db.$queryRaw`SELECT * FROM stock_hold ORDER BY source_id`,
    salon: (await salonOrders(north).expect(200)).body,
    client: (await ctx.http().get('/v1/client/shop/orders').set(anna).expect(200)).body,
    links: await Promise.all(
      links.map(async (path) => (await ctx.http().get(path).expect(200)).body),
    ),
  });
  const before = await snapshot();
  expect(before.orders).toHaveLength(3);
  expect(before.links).toHaveLength(3);
  expect(before.items.filter((i) => i.saleId)).toHaveLength(1);
  // The client already sees an order the migration has not reached yet, under its final id.
  const list = async () => (await ctx.http().get(ORDERS).set(anna).expect(200)).body.orders;
  const early = await list();
  expect(early).toHaveLength(2);

  await run();
  expect(await snapshot()).toEqual(before);
  const carried = async () =>
    db.shopOrder.findMany({ include: { clientOrder: true }, orderBy: { id: 'asc' } });
  const first = await carried();
  for (const row of first) {
    expect(row.clientOrder).toEqual({
      id: row.id,
      personId: row.personId,
      idempotencyKey: null,
      basketVersion: null,
      createdAt: row.createdAt,
    });
    expect(row.sellerId).toBe(row.email === EWA ? null : north.sellerId);
  }
  expect((await list()).map((o: ClientOrderResponse) => [o.id, o.totalGrosze])).toEqual(
    early.map((o: ClientOrderResponse) => [o.id, o.totalGrosze]),
  );

  await run();
  expect(await snapshot()).toEqual(before);
  expect(await carried()).toEqual(first);
  expect(await db.clientOrder.count()).toBe(3);

  // A run interrupted between its two statements is finished by the next one.
  await db.shopOrder.updateMany({ data: { clientOrderId: null, sellerId: null } });
  await run();
  expect(await carried()).toEqual(first);
});

describe('personal data', () => {
  async function customer(salon: Salon) {
    return ctx.prisma.customer.create({
      data: { organizationId: salon.orgId, name: 'Anna', email: ANNA, phone: '+48600700800' },
    });
  }
  const erase = (salon: Salon, { id, version }: { id: string; version: number }) =>
    ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${id}/anonymize`)
      .set(salon.owner.auth)
      .send({ version });

  it('the client downloads all parts; a company exports only its own', async () => {
    const { order } = await ordered();
    const { body } = await ctx.http().get('/v1/client/export').set(anna).expect(200);
    expectShape('ClientDataExport', body);
    expect(body.orders).toHaveLength(2);
    expect(body.orders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          orderId: order.id,
          salon: 'North Centrum',
          email: ANNA,
          totalGrosze: 7000,
        }),
        expect.objectContaining({ orderId: order.id, salon: 'South Centrum', totalGrosze: 2300 }),
      ]),
    );
    const { id } = await customer(north);
    const salon = await ctx
      .http()
      .get(`/v1/organizations/${north.orgId}/customers/${id}/export`)
      .set(north.owner.auth)
      .expect(200);
    expectShape('CustomerExport', salon.body);
    expect(salon.body.orders).toMatchObject([{ salon: 'North Centrum', totalGrosze: 7000 }]);
    expect(JSON.stringify(salon.body)).not.toMatch(/South|Brush/);
    expect(JSON.stringify(salon.body)).not.toContain(order.id);
  });

  it('erasure takes the contact out of the parts of that company only, open ones too', async () => {
    const { order } = await ordered();
    const mine = partAt(order, north).id;
    const other = partAt(order, south).id;
    const atNorth = await customer(north);
    await erase(north, atNorth).expect(200);
    const row = await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: mine } });
    expect(row).toMatchObject({
      name: '#' + mine.slice(0, 8).toUpperCase(),
      status: 'new',
      personId: null,
      phone: null,
      totalGrosze: 7000,
    });
    expect(JSON.stringify(row)).not.toContain(ANNA);
    expect(
      await ctx.prisma.shopOrderMail.count({ where: { orderId: mine, recipient: ANNA } }),
    ).toBe(0);
    // The salon can still finish it. Nobody is written to, and the queue is not blocked.
    await change(north, mine, 'accepted').expect(200);
    await change(north, mine, 'delivered').expect(200);
    expect(await ctx.prisma.productSale.count()).toBe(1);
    ctx.mail.clear();
    await ctx.app.get(ShippingMail).flush();
    expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
    expect(ctx.mail.sent.map((m) => m.to).sort()).toEqual([north.owner.email, south.owner.email]);
    const [left] = (await ctx.http().get(ORDERS).set(anna).expect(200)).body.orders;
    expect(left.parts.map((p: { id: string }) => p.id)).toEqual([other]);
    const whole = { where: { id: order.id } };
    expect((await ctx.prisma.clientOrder.findUniqueOrThrow(whole)).personId).toBeTruthy();

    await erase(south, await customer(south)).expect(200);
    expect(await ctx.prisma.clientOrder.findUniqueOrThrow(whole)).toMatchObject({
      personId: null,
      idempotencyKey: null,
    });
    expect(JSON.stringify(await ctx.prisma.shopOrder.findMany())).not.toContain(ANNA);
  });

  it('includes delivery in the total and removes the delivery details from the export on erasure', async () => {
    await ctx.prisma.location.update({
      where: { id: north.locationId },
      data: { shopFulfillment: ['shipping'], shippingPriceGrosze: 1450 },
    });
    const contact = {
      name: 'Anna Kowalska',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
    };
    await ctx
      .http()
      .post(`/v1/client/locations/${north.slug}/shop/orders`)
      .set(anna)
      .send({
        ...contact,
        locale: 'pl',
        country: 'PL',
        items: [{ productId: comb.marketOfferId, quantity: 2 }],
      })
      .expect(201);
    const download = async () =>
      (await ctx.http().get('/v1/client/export').set(anna).expect(200)).body.orders;
    expect(await download()).toMatchObject([
      {
        ...contact,
        items: [{ quantity: 2, priceGrosze: 3500 }],
        shippingGrosze: 1450,
        totalGrosze: 8450,
        currency: 'PLN',
      },
    ]);
    await erase(north, await customer(north)).expect(200);
    expect(await download()).toEqual([]);
    const row = await ctx.prisma.shopOrder.findFirstOrThrow();
    expect(row).toMatchObject({
      phone: null,
      street: null,
      postalCode: null,
      city: null,
      totalGrosze: 8450,
    });
    expect(row.name).not.toBe(contact.name);
  });

  it('does not send a pending confirmation with a link to an erased part of another salon', async () => {
    const { order } = await ordered();
    const queued = await ctx.prisma.shopOrderMail.findFirstOrThrow({ where: { recipient: ANNA } });
    const [kept, erased] =
      queued.orderId === partAt(order, north).id ? [north, south] : [south, north];
    const url = (salon: Salon) => ctx.app.get(ShippingService).url(partAt(order, salon).id);
    expect(queued.text).toContain(url(erased));
    await change(kept, queued.orderId, 'accepted').expect(200);
    await erase(erased, await customer(erased)).expect(200);

    ctx.mail.clear();
    await ctx.app.get(ShippingMail).flush();
    const messages = ctx.mail.sent.filter((mail) => mail.to === ANNA);
    expect(messages.map((mail) => mail.text)).not.toContain(queued.text);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.text).toContain(url(kept));
    expect(messages[0]!.text).not.toContain(url(erased));
  });

  it('forgets the buyer of the whole order when both companies erase at once', async () => {
    const { order } = await ordered();
    await ctx.app.get(ShippingMail).flush();
    const cards = await Promise.all([customer(north), customer(south)]);
    await Promise.all([erase(north, cards[0]).expect(200), erase(south, cards[1]).expect(200)]);

    const whole = await ctx.prisma.clientOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(whole).toMatchObject({ personId: null, idempotencyKey: null });
    expect((await ctx.http().get('/v1/client/export').set(anna).expect(200)).body.orders).toEqual(
      [],
    );
  });

  it('a deleted account leaves the salons’ orders without a link to it', async () => {
    await ordered();
    await ctx.prisma.person.delete({ where: { email: ANNA } });
    expect(await ctx.prisma.clientOrder.count({ where: { personId: null } })).toBe(1);
    expect(await ctx.prisma.shopOrder.count({ where: { personId: null } })).toBe(2);
  });
});
