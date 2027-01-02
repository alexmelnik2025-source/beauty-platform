import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import type { MarketBasketResponse } from '../src/shop/market-basket.schemas';
import { publishMarket, suspendMarket } from './country-fixture';
import {
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import {
  clientLogin,
  createOffer,
  openSalon,
  pickupSlots,
  type Auth,
  type Offer,
  type Salon,
} from './market-fixture';

/** Task A19L: one server basket with offers of several verified sellers in Poland. */
const ANNA = 'anna.basket@example.com';
const EWA = 'ewa.basket@example.com';
const PATH = '/v1/client/market/basket';

let ctx: TestContext;
let owner: SignedInUser;
let anna: Auth;
let north: Salon;
let south: Salon;
let comb: Offer;
let brush: Offer;

function expectShape(name: string, body: unknown): void {
  const result = registeredResponseSchema(name).safeParse(body);
  expect(result.error?.issues ?? [], `response does not match ${name}`).toEqual([]);
}
const login = (email: string) => clientLogin(ctx, email);
const offer = (salon: Salon, name: string, priceGrosze: number, extra: object = {}) =>
  createOffer(ctx, salon, name, priceGrosze, extra);
async function read(auth = anna): Promise<MarketBasketResponse> {
  const { body } = await ctx.http().get(PATH).set(auth).expect(200);
  expectShape('MarketBasket', body);
  return body;
}
const put = (id: string, quantity: number, revision: number, auth = anna) =>
  ctx.http().put(`${PATH}/items/${id}`).set(auth).send({ quantity, revision });
/** Set a quantity against the current revision. */
async function add({ marketOfferId }: Offer, quantity = 1, auth = anna) {
  const { revision } = await read(auth);
  const { body } = await put(marketOfferId, quantity, revision, auth).expect(200);
  expectShape('MarketBasket', body);
  return body as MarketBasketResponse;
}
const confirm = (version: string | undefined, auth = anna) =>
  ctx.http().post(`${PATH}/confirm`).set(auth).send({ version });
const merge = (
  items: { marketOfferId: string; quantity: number }[],
  mergeId = randomUUID(),
  auth = anna,
) => ctx.http().post(`${PATH}/merge`).set(auth).send({ mergeId, items });
const slots = (salon: Salon) => pickupSlots(ctx, salon);
async function choose(salon: Salon) {
  const { revision } = await read();
  const pickupAt = (await slots(salon)).at(-1);
  const { body } = await ctx
    .http()
    .put(`${PATH}/pickups/${salon.slug}`)
    .set(anna)
    .send({ revision, pickupAt })
    .expect(200);
  return body as MarketBasketResponse;
}
/** A confirmed basket with one offer of each salon. */
async function confirmed() {
  await add(comb, 2);
  await add(brush);
  await choose(north);
  const { calculation } = await choose(south);
  const { body } = await confirm(calculation?.version).expect(200);
  expect(body.calculation).toMatchObject({ version: calculation?.version, confirmed: true });
  return body as MarketBasketResponse;
}
function expectConflict(res: { status: number; body: Record<string, unknown> }, code: string) {
  expect(res.status).toBe(409);
  expectError(res.body, code);
  expectShape('MarketBasketConflict', res.body);
  return res.body.basket as MarketBasketResponse;
}
const reasons = (basket: MarketBasketResponse) => basket.unavailable.map((u) => u.reason);

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen(0, '127.0.0.1');
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  north = await openSalon(ctx, owner, 'North');
  south = await openSalon(ctx, owner, 'South');
  comb = await offer(north, 'Comb', 3500);
  brush = await offer(south, 'Brush', 2300);
  anna = await login(ANNA);
});

describe('the calculation', () => {
  it('has a part and a sum per salon and one total, without showing or reserving stock', async () => {
    expect(await read()).toMatchObject({ revision: 0, country: 'PL', calculation: null });
    expect(await ctx.prisma.marketBasket.count()).toBe(0);
    await add(comb, 2);
    const basket = await add(brush, 3);
    expect(basket).toMatchObject({
      revision: 2,
      currency: 'PLN',
      totalGrosze: 13900,
      unavailable: [],
      calculation: { confirmed: false },
    });
    expect(basket.parts).toMatchObject([
      {
        salon: { slug: north.slug, city: 'Warszawa' },
        pickup: { at: null, timezone: 'Europe/Warsaw', lapsed: false },
        items: [{ name: 'Comb', quantity: 2, priceGrosze: 3500, totalGrosze: 7000 }],
        subtotalGrosze: 7000,
      },
      { salon: { slug: south.slug }, subtotalGrosze: 6900 },
    ]);
    expect(JSON.stringify(basket)).not.toMatch(/stock"|stockQuantity|purchasePrice|sellerId/);
    expect(await ctx.prisma.$queryRaw`SELECT * FROM stock_hold`).toEqual([]);
    // Reading again keeps the same calculation.
    expect(await read()).toEqual(basket);
  });

  it('refuses prices, totals and salons sent by the client', async () => {
    for (const extra of [{ priceGrosze: 1 }, { currency: 'EUR' }, { sellerId: north.sellerId }])
      await ctx
        .http()
        .put(`${PATH}/items/${comb.marketOfferId}`)
        .set(anna)
        .send({ quantity: 1, revision: 0, ...extra })
        .expect(400);
    for (const quantity of [-1, 1.5, 1000, 1_000_000])
      await put(comb.marketOfferId, quantity, 0).expect(400);
    expect(await ctx.prisma.marketBasketItem.count()).toBe(0);
  });
});

describe('what may be added', () => {
  it('excludes a three-decimal currency from the Polish total', async () => {
    await add(comb, 2);
    await add(brush);
    await ctx.prisma.product.update({ where: { id: brush.id }, data: { currency: 'KWD' } });
    const fresh = await read();
    expect(fresh.unavailable).toMatchObject([
      { marketOfferId: brush.marketOfferId, reason: 'not_offered' },
    ]);
    expect(fresh.totalGrosze).toBe(7000);
    expect(fresh.totalGrosze).toBe(
      fresh.parts.flatMap((p) => p.items).reduce((sum, i) => sum + i.totalGrosze, 0),
    );
  });

  it('takes only offers published in the Polish Market by a verified seller', async () => {
    const salonOnly = await offer(north, 'Salon only', 1000, { inMarketplace: false });
    await put(salonOnly.marketOfferId, 1, 0).expect(404);
    await put(comb.id, 1, 0).expect(404);
    await put(randomUUID(), 1, 0).expect(404);
    await put('nonsense', 1, 0).expect(404);
    await ctx.prisma.seller.update({ where: { id: north.sellerId }, data: { status: 'blocked' } });
    await put(comb.marketOfferId, 1, 0).expect(404);
    await ctx.prisma.location.update({
      where: { id: south.locationId },
      data: { shopFulfillment: ['shipping'] },
    });
    await put(brush.marketOfferId, 1, 0).expect(404);
    expect(await ctx.prisma.marketBasket.count()).toBe(0);
  });

  it('stays in Poland even with a second enabled country', async () => {
    await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
    await ctx.prisma.$transaction([
      ctx.prisma.product.update({
        where: { id: brush.id },
        data: { country: 'LV', currency: 'EUR' },
      }),
      ctx.prisma.location.update({
        where: { id: south.locationId },
        data: { country: 'LV', currency: 'EUR' },
      }),
      ctx.prisma.sellerCountry.create({ data: { sellerId: south.sellerId, countryCode: 'LV' } }),
    ]);
    await put(brush.marketOfferId, 1, 0).expect(404);
    await add(comb);
    const person = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
    await ctx.prisma.clientMarket.create({ data: { personId: person.id, country: 'LV' } });
    const abroad = await read();
    expect(abroad).toMatchObject({ country: 'PL', parts: [], totalGrosze: 0 });
    expect(reasons(abroad)).toEqual(['market_unavailable']);
    await put(brush.marketOfferId, 1, abroad.revision).expect(404);
  });

  it('is bounded by free stock, also after a hold of someone else', async () => {
    expect(expectConflict(await put(comb.marketOfferId, 6, 0), 'OUT_OF_STOCK').parts).toEqual([]);
    const basket = await add(comb, 5);
    const over = await put(comb.marketOfferId, 6, basket.revision);
    expect(expectConflict(over, 'OUT_OF_STOCK').totalGrosze).toBe(17500);
    const ewa = await login(EWA);
    const [pickupAt] = await slots(north);
    await ctx
      .http()
      .post(`/v1/client/locations/${north.slug}/shop/pickups`)
      .set(ewa)
      .send({
        locale: 'pl',
        pickupAt,
        items: [{ productId: comb.marketOfferId, quantity: 3 }],
      })
      .expect(201);
    const now = await read();
    expect(reasons(now)).toEqual(['not_enough_stock']);
    expect(now.totalGrosze).toBe(0);
    // Fewer is allowed while it is still too many; then it fits.
    expect(reasons(await add(comb, 4))).toEqual(['not_enough_stock']);
    expect((await add(comb, 2)).totalGrosze).toBe(7000);
  });

  it('holds at most 50 different offers', async () => {
    await add(comb);
    const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
    await ctx.prisma.marketBasketItem.createMany({
      data: Array.from({ length: 49 }, () => ({
        personId,
        marketOfferId: randomUUID(),
        locationId: north.locationId,
        quantity: 1,
        name: 'Old',
        salonName: 'North',
        priceGrosze: 100,
        currency: 'PLN',
      })),
    });
    expectConflict(await put(brush.marketOfferId, 1, 1), 'BASKET_FULL');
    const { body } = await merge([{ marketOfferId: brush.marketOfferId, quantity: 1 }]).expect(200);
    expect(body.skipped).toEqual([{ marketOfferId: brush.marketOfferId, reason: 'basket_full' }]);
  });
});

describe('two devices and repeated requests', () => {
  it(
    'handles ten parallel +1 edits, then refuses more than the remaining stock',
    { timeout: 15_000 },
    async () => {
      const clips = await offer(north, 'Clips', 101, { stockQuantity: 11 });
      const first = await add(clips);
      // Each tap builds on the previous local edit. PUT takes the new quantity, not a delta.
      const taps = Array.from({ length: 10 }, (_, i) => ({
        quantity: i + 2,
        revision: first.revision + i,
      }));
      const send = ({ quantity, revision }: (typeof taps)[number]) =>
        put(clips.marketOfferId, quantity, revision);
      const results = await Promise.all(taps.map(send));
      for (const [i, response] of results.entries()) {
        // A request that arrived before its predecessor must be retried after that edit.
        if (response.status === 409) {
          expectConflict(response, 'BASKET_CHANGED');
          await send(taps[i]!).expect(200);
        } else {
          expect(response.status).toBe(200);
        }
      }
      const last = await read();
      expect(last).toMatchObject({
        revision: first.revision + 10,
        parts: [{ items: [{ quantity: 11 }] }],
        totalGrosze: 1111,
      });
      const extra = await Promise.all(
        Array.from({ length: 10 }, () => put(clips.marketOfferId, 12, last.revision)),
      );
      for (const response of extra) expect(expectConflict(response, 'OUT_OF_STOCK')).toEqual(last);
      expect(await read()).toEqual(last);
    },
  );

  it('refuses an increase when the salon is selling the last spare piece', async () => {
    const before = await add(comb, 1);
    const [result] = await ctx.prisma.$transaction(async (tx) => {
      // Hold the write until the new stock is committed, even if the request read old stock.
      await tx.product.update({ where: { id: comb.id }, data: { stockQuantity: 1 } });
      await tx.$queryRaw`SELECT person_id FROM market_basket_item
        WHERE market_offer_id = ${comb.marketOfferId}::uuid FOR UPDATE`;
      const pending = put(comb.marketOfferId, 2, before.revision).then((response) => response);
      await expect
        .poll(
          async () => {
            const rows = await tx.$queryRaw<unknown[]>`
              SELECT DISTINCT pid FROM pg_locks
              WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
            return rows.length;
          },
          { timeout: 3000 },
        )
        .toBe(1);
      return [pending] as const;
    });
    const fresh = expectConflict(await result, 'OUT_OF_STOCK');
    expect(fresh).toMatchObject({
      revision: before.revision,
      parts: [{ items: [{ quantity: 1 }] }],
      unavailable: [],
    });
    expect(await read()).toEqual(fresh);
  });

  it('rejects an edit of an older basket with the fresh one, and accepts a repeat', async () => {
    const first = await put(comb.marketOfferId, 2, 0).expect(200);
    // The answer was lost: the same request again changes nothing.
    const again = await put(comb.marketOfferId, 2, 0).expect(200);
    expect(again.body).toEqual(first.body);
    const fresh = expectConflict(await put(brush.marketOfferId, 1, 0), 'BASKET_CHANGED');
    expect(fresh).toEqual(first.body);
    const removed = await put(comb.marketOfferId, 0, fresh.revision).expect(200);
    expect(removed.body).toMatchObject({ parts: [], calculation: null });
    // A delayed duplicate of the first request must not bring the offer back.
    expectConflict(await put(comb.marketOfferId, 2, 0), 'BASKET_CHANGED');
    await put(comb.marketOfferId, 0, 0).expect(200);
  });

  it('lets one of two simultaneous edits win and creates one basket', async () => {
    const results = await Promise.all([
      put(comb.marketOfferId, 1, 0),
      put(comb.marketOfferId, 3, 0),
      put(brush.marketOfferId, 1, 0),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await ctx.prisma.marketBasket.count()).toBe(1);
    expect(await ctx.prisma.marketBasketItem.count()).toBe(1);
    expect((await read()).revision).toBe(1);
  });
});

describe('pickup times', () => {
  it('accepts a time of a salon in the basket only, and tells when it is no longer possible', async () => {
    await add(comb);
    const [first, second] = await slots(north);
    const send = (slug: string, pickupAt: string, revision = 1) =>
      ctx.http().put(`${PATH}/pickups/${slug}`).set(anna).send({ pickupAt, revision });
    await send(south.slug, first!).expect(404);
    await send('missing', first!).expect(404);
    expectError(
      (await send(north.slug, '2020-01-01T10:00:00Z').expect(409)).body,
      'INVALID_PICKUP_TIME',
    );
    const saved = await send(north.slug, first!).expect(200);
    expect(saved.body.parts[0].pickup).toMatchObject({ at: first, lapsed: false });
    await send(north.slug, first!).expect(200);
    expectConflict(await send(north.slug, second!), 'BASKET_CHANGED');
    await ctx.prisma.workingHours.deleteMany({ where: { staffId: north.staffId } });
    expect((await read()).parts[0]!.pickup).toMatchObject({ at: null, lapsed: true });
  });

  it('forgets the time with the last offer of the salon', async () => {
    await add(comb);
    await choose(north);
    await add(comb, 0);
    expect(await ctx.prisma.marketBasketPickup.count()).toBe(0);
  });
});

describe('confirming', () => {
  it('keeps the confirmation when the remaining stock still covers the order', async () => {
    const before = await confirmed();
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 2 } });
    expect(await read()).toEqual(before);
  });

  it('reports a conflict if the salon ends a promotion during confirmation', async () => {
    const stock = `/v1/organizations/${north.orgId}/locations/${north.locationId}/shop/stock/products/${comb.id}`;
    const { body } = await ctx.http().get(stock).set(owner.auth).expect(200);
    const sale = await ctx
      .http()
      .patch(stock)
      .set(owner.auth)
      .send({ version: body.version, action: 'promotion', priceGrosze: 2500 })
      .expect(200);
    await add(comb, 2);
    const before = await choose(north);
    expect(before.totalGrosze).toBe(5000);
    // Pause the confirmation after it read the prices, while saving the agreed lines.
    const [result] = await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT person_id FROM market_basket_item
        WHERE market_offer_id = ${comb.marketOfferId}::uuid FOR UPDATE`;
      const pending = confirm(before.calculation?.version).then((response) => response);
      await expect
        .poll(
          async () => {
            const rows = await ctx.prisma.$queryRaw<unknown[]>`
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query LIKE '%market_basket_item%'`;
            return rows.length;
          },
          { timeout: 3000 },
        )
        .toBe(1);
      await ctx
        .http()
        .patch(stock)
        .set(owner.auth)
        .send({ version: sale.body.version, action: 'promotion', priceGrosze: null })
        .expect(200);
      return [pending] as const;
    });
    const fresh = expectConflict(await result, 'BASKET_CHANGED');
    expect(fresh).toMatchObject({ totalGrosze: 7000, calculation: { confirmed: false } });
    expect(fresh.parts[0]!.items[0]!.previousPriceGrosze).toBe(2500);
    expect(await read()).toEqual(fresh);
  });

  it('needs a pickup time in every salon and can be repeated', async () => {
    expectConflict(await confirm(randomUUID()), 'BASKET_CHANGED');
    await add(comb);
    await add(brush);
    const { calculation } = await choose(north);
    expectConflict(await confirm(calculation?.version), 'PICKUP_TIME_REQUIRED');
    const ready = await choose(south);
    expect(ready.calculation?.version).not.toBe(calculation?.version);
    expectConflict(await confirm(calculation?.version), 'BASKET_CHANGED');
    const done = await confirm(ready.calculation?.version).expect(200);
    expect(done.body.calculation.confirmed).toBe(true);
    expect((await confirm(ready.calculation?.version).expect(200)).body).toEqual(done.body);
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
  });

  it('asks again after a price change and shows the previous price', async () => {
    const before = await confirmed();
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { priceGrosze: 4000 } });
    const fresh = expectConflict(await confirm(before.calculation?.version), 'BASKET_CHANGED');
    expect(fresh).toMatchObject({ totalGrosze: 10300, calculation: { confirmed: false } });
    expect(fresh.parts[0]!.items[0]).toMatchObject({
      priceGrosze: 4000,
      previousPriceGrosze: 3500,
    });
    // The calculation sent with the refusal is the one to confirm.
    const done = await confirm(fresh.calculation?.version).expect(200);
    expect(done.body.parts[0].items[0].previousPriceGrosze).toBeNull();
    expect(done.body.calculation).toMatchObject({
      version: fresh.calculation?.version,
      confirmed: true,
    });
    expect(await read()).toEqual(done.body);
  });

  it.each([
    [
      'the last pieces are gone',
      () => ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 0 } }),
      'sold_out',
    ],
    [
      'there are too few',
      () => ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 1 } }),
      'not_enough_stock',
    ],
    [
      'the offer is withdrawn',
      () => ctx.prisma.product.update({ where: { id: comb.id }, data: { inMarketplace: false } }),
      'not_offered',
    ],
    [
      'the offer is deleted',
      () => ctx.prisma.product.delete({ where: { id: comb.id } }),
      'not_offered',
    ],
    [
      'the seller is blocked',
      () =>
        ctx.prisma.seller.update({ where: { id: north.sellerId }, data: { status: 'blocked' } }),
      'seller_unavailable',
    ],
    [
      'the salon pauses its shop',
      () =>
        ctx.prisma.location.update({ where: { id: north.locationId }, data: { shopPaused: true } }),
      'seller_unavailable',
    ],
  ])('asks again when %s and keeps the line out of the totals', async (_, change, reason) => {
    const before = await confirmed();
    await change();
    const fresh = expectConflict(await confirm(before.calculation?.version), 'BASKET_CHANGED');
    expect(fresh.unavailable).toEqual([
      {
        marketOfferId: comb.marketOfferId,
        name: 'Comb',
        salon: 'North Centrum',
        quantity: 2,
        reason,
      },
    ]);
    expect(fresh).toMatchObject({ totalGrosze: 2300, calculation: { confirmed: false } });
    expect(fresh.parts.map((p) => p.salon.slug)).toEqual([south.slug]);
    // The rest can still be confirmed, and the line can be removed.
    await confirm(fresh.calculation?.version).expect(200);
    const left = await put(comb.marketOfferId, 0, fresh.revision).expect(200);
    expect(left.body.unavailable).toEqual([]);
  });

  it('has nothing to confirm while the Market is suspended', async () => {
    await confirmed();
    await suspendMarket(ctx);
    const closed = await read();
    expect(closed).toMatchObject({ currency: null, parts: [], totalGrosze: 0 });
    expect(reasons(closed)).toEqual(['market_unavailable', 'market_unavailable']);
    expectConflict(await confirm(closed.calculation?.version), 'BASKET_EMPTY');
  });

  it('renews unchanged terms silently, but still refuses a price change on expiry', async () => {
    await add(comb);
    const before = await choose(north);
    const expire = () => ctx.prisma.marketBasket.updateMany({ data: { expiresAt: new Date() } });
    await expire();
    const renewed = await read();
    expect(renewed.calculation?.version).toBe(before.calculation?.version);
    expect(Date.parse(renewed.calculation!.expiresAt)).toBeGreaterThan(Date.now());
    await expire();
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { priceGrosze: 4200 } });
    const fresh = expectConflict(await confirm(before.calculation?.version), 'BASKET_CHANGED');
    expect(fresh.totalGrosze).toBe(4200);
    await expire();
    const { body } = await confirm(fresh.calculation?.version).expect(200);
    expect(body.calculation).toMatchObject({
      version: fresh.calculation?.version,
      confirmed: true,
    });
  });

  it('expires', async () => {
    const before = await confirmed();
    const expiresAt = Date.parse(before.calculation!.expiresAt);
    expect(expiresAt - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    await ctx.prisma.marketBasket.updateMany({ data: { expiresAt: new Date() } });
    const fresh = expectConflict(await confirm(before.calculation?.version), 'BASKET_CHANGED');
    expect(fresh).toMatchObject({ totalGrosze: before.totalGrosze, revision: before.revision });
    expect(fresh.calculation?.confirmed).toBe(false);
  });

  it('follows the cosmetics permission when the country requires it', async () => {
    const mask = await offer(north, 'Mask', 5000);
    await ctx.prisma.catalogProduct.updateMany({
      where: { name: 'Mask' },
      data: { category: 'hair_care' },
    });
    await add(comb);
    await add(mask);
    const where = { countryCode_version: { countryCode: 'PL', version: 1 } };
    await ctx.prisma.countrySettings.update({ where, data: { requireMarketCosmetics: true } });
    try {
      const basket = await read();
      expect(basket.unavailable).toMatchObject([{ name: 'Mask', reason: 'not_offered' }]);
      expect(basket.totalGrosze).toBe(3500);
      await put(mask.marketOfferId, 2, basket.revision).expect(404);
    } finally {
      await ctx.prisma.countrySettings.update({ where, data: { requireMarketCosmetics: false } });
    }
  });
});

describe('taking over a guest basket', () => {
  it('takes 50 of 200 published offers and reports each excess line once', async () => {
    const { catalogProductId } = await ctx.prisma.product.findUniqueOrThrow({
      where: { id: comb.id },
    });
    const items = Array.from({ length: 200 }, () => ({ marketOfferId: randomUUID(), quantity: 1 }));
    await ctx.prisma.product.createMany({
      data: items.map(({ marketOfferId }, index) => ({
        marketOfferId,
        catalogProductId,
        locationId: north.locationId,
        name: 'Comb ' + index,
        variantLabel: String(index),
        country: 'PL',
        currency: 'PLN',
        priceGrosze: 101,
        inSalonShop: true,
        inMarketplace: true,
      })),
    });
    const { body } = await merge(items).expect(200);
    expectShape('MergedMarketBasket', body);
    expect(body.skipped).toEqual(
      items.slice(50).map(({ marketOfferId }) => ({ marketOfferId, reason: 'basket_full' })),
    );
    expect(body.basket.parts[0].items).toHaveLength(50);
    expect(body.basket.totalGrosze).toBe(5050);
    await merge([...items, { marketOfferId: brush.marketOfferId, quantity: 1 }]).expect(400);
    expect(await read()).toEqual(body.basket);
  });

  it('scopes a guest merge to its owner even after 30 days', async () => {
    const mergeId = randomUUID();
    const items = [{ marketOfferId: comb.marketOfferId, quantity: 2 }];
    const phone = await login(ANNA);
    const send = (auth: Auth) => merge(items, mergeId, auth).expect(200);
    const [one, two] = await Promise.all([send(anna), send(phone)]);
    expect(two.body).toEqual(one.body);
    expect(one.body.basket.revision).toBe(1);
    expect(await ctx.prisma.marketBasketMerge.count()).toBe(1);
    const mine = await add(brush);
    await ctx.prisma.marketBasketMerge.updateMany({
      data: { createdAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    const other = await login(EWA);
    const guest = await send(other);
    expect(guest.body.basket).toMatchObject({ revision: 1, totalGrosze: 7000 });
    expect(guest.body.basket.parts).toHaveLength(1);
    expect(await read()).toEqual(mine);
  });

  it('does not increase a withdrawn line from a guest basket or change it on retry', async () => {
    await add(comb);
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { inMarketplace: false } });
    const before = await read();
    const items = [{ marketOfferId: comb.marketOfferId, quantity: 4 }];
    const mergeId = randomUUID();
    const { body } = await merge(items, mergeId).expect(200);
    expect(body.skipped).toEqual([{ marketOfferId: comb.marketOfferId, reason: 'not_offered' }]);
    expect(body.basket).toEqual(before);
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { inMarketplace: true } });
    const retry = await merge(items, mergeId).expect(200);
    expect(retry.body.skipped).toEqual(body.skipped);
    expect(retry.body.basket.totalGrosze).toBe(3500);
  });

  it.each([1, 6])('skips a guest cosmetic without permission (quantity %i)', async (quantity) => {
    const mask = await offer(north, 'Mask', 5000);
    await ctx.prisma.catalogProduct.update({
      where: { id: mask.catalogProductId! },
      data: { category: 'hair_care' },
    });
    const where = { countryCode_version: { countryCode: 'PL', version: 1 } };
    await ctx.prisma.countrySettings.update({ where, data: { requireMarketCosmetics: true } });
    try {
      const { marketOfferId } = mask;
      await put(marketOfferId, quantity, 0).expect(404);
      const { body } = await merge([{ marketOfferId, quantity }]).expect(200);
      expect(body.skipped).toEqual([{ marketOfferId, reason: 'not_offered' }]);
      expect(body.basket).toEqual(await read());
      expect(body.basket).toMatchObject({ revision: 0, parts: [], unavailable: [] });
    } finally {
      await ctx.prisma.countrySettings.update({ where, data: { requireMarketCosmetics: false } });
    }
  });

  it('unites both baskets once, with the larger quantity', async () => {
    await add(comb, 2);
    const mergeId = randomUUID();
    const items = [
      { marketOfferId: comb.marketOfferId, quantity: 1 },
      { marketOfferId: brush.marketOfferId, quantity: 3 },
    ];
    const both = await Promise.all([merge(items, mergeId), merge(items, mergeId)]);
    for (const { status, body } of both) {
      expect(status).toBe(200);
      expectShape('MergedMarketBasket', body);
      expect(body).toMatchObject({ skipped: [], basket: { revision: 2, totalGrosze: 13900 } });
    }
    // The client removes an offer; a late repeat must not bring it back.
    await add(brush, 0);
    const late = await merge([...items].reverse(), mergeId).expect(200);
    expect(late.body.basket.totalGrosze).toBe(7000);
    const reused = await merge([{ ...items[0]!, quantity: 4 }], mergeId).expect(422);
    expectError(reused.body, 'IDEMPOTENCY_KEY_REUSED');
    // Another device with the same offers does not double them.
    const other = await merge(items).expect(200);
    expect(other.body.basket.totalGrosze).toBe(13900);
  });

  it('keeps what is sold out and names what is not offered, the same on repeat', async () => {
    await ctx.prisma.product.update({ where: { id: comb.id }, data: { stockQuantity: 0 } });
    const hidden = await offer(north, 'Hidden', 1000, { inMarketplace: false });
    const unknown = randomUUID();
    const mergeId = randomUUID();
    const items = [comb.marketOfferId, brush.marketOfferId, hidden.marketOfferId, unknown].map(
      (marketOfferId) => ({ marketOfferId, quantity: 9 }),
    );
    const { body } = await merge(items, mergeId).expect(200);
    expect(body.skipped).toEqual([
      { marketOfferId: hidden.marketOfferId, reason: 'not_offered' },
      { marketOfferId: unknown, reason: 'not_offered' },
    ]);
    expect(body.basket.unavailable).toHaveLength(2);
    expect(reasons(body.basket).sort()).toEqual(['not_enough_stock', 'sold_out']);
    expect(JSON.stringify(body)).not.toContain('Hidden');
    expect((await merge(items, mergeId).expect(200)).body).toEqual(body);
  });

  it('refuses duplicates and an empty list', async () => {
    const line = { marketOfferId: comb.marketOfferId, quantity: 1 };
    await merge([]).expect(400);
    await merge([line, { ...line, marketOfferId: comb.marketOfferId.toUpperCase() }]).expect(400);
  });
});

describe('privacy', () => {
  it('keeps the baskets of two clients apart', async () => {
    const ewa = await login(EWA);
    const mine = await confirmed();
    const person = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
    await ctx.http().get(`${PATH}/${person.id}`).set(ewa).expect(404);
    expect(await read(ewa)).toMatchObject({ revision: 0, parts: [], unavailable: [] });
    expectConflict(await confirm(mine.calculation?.version, ewa), 'BASKET_CHANGED');
    await put(comb.marketOfferId, 0, mine.revision, ewa).expect(200);
    const [pickupAt] = await slots(north);
    await ctx
      .http()
      .put(`${PATH}/pickups/${north.slug}`)
      .set(ewa)
      .send({ revision: 0, pickupAt })
      .expect(404);
    await add(brush, 1, ewa);
    expect(await read()).toEqual(mine);
  });

  it('is part of "Download my data"', async () => {
    await add(comb, 2);
    const { parts } = await choose(north);
    const { body } = await ctx.http().get('/v1/client/export').set(anna).expect(200);
    expectShape('ClientDataExport', body);
    expect(body.basket).toMatchObject([
      { product: 'Comb', salon: 'North Centrum', quantity: 2, pickupAt: parts[0]!.pickup.at },
    ]);
  });

  async function erase(salon: Salon) {
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: salon.orgId, name: 'Anna', email: ANNA, phone: '+48600700800' },
    });
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
  }

  it('an erased client loses the part of that company, then the whole basket', async () => {
    const before = await confirmed();
    await erase(north);
    const left = await read();
    expect(left.parts.map((p) => p.salon.slug)).toEqual([south.slug]);
    expect(left).toMatchObject({ unavailable: [], calculation: { confirmed: false } });
    expect(left.revision).toBeGreaterThan(before.revision);
    expect(
      await ctx.prisma.marketBasketPickup.count({ where: { locationId: north.locationId } }),
    ).toBe(0);
    await merge([{ marketOfferId: brush.marketOfferId, quantity: 1 }]).expect(200);
    await erase(south);
    expect(await ctx.prisma.marketBasket.count()).toBe(0);
    expect(await ctx.prisma.marketBasketMerge.count()).toBe(0);
  });

  it('a deleted account takes the basket with it', async () => {
    await confirmed();
    await ctx.prisma.person.delete({ where: { email: ANNA } });
    expect(await ctx.prisma.marketBasket.count()).toBe(0);
    expect(await ctx.prisma.marketBasketItem.count()).toBe(0);
    expect(await ctx.prisma.marketBasketPickup.count()).toBe(0);
  });

  it('limits requests per client', async () => {
    const statuses = [];
    for (let i = 0; i < 121; i++) statuses.push((await ctx.http().get(PATH).set(anna)).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(120);
    expect(statuses.at(-1)).toBe(429);
    await read(await login(EWA));
  });
});

it('shows only the legal identity of each selected seller and renews consent on change', async () => {
  const before = await confirmed();
  const identity = {
    legalName: 'North Example Sp. z o.o.',
    registrationNumber: 'N-123',
    registrationCountry: 'PL',
    legalAddress: 'Testowa 12, 00-123 Warszawa',
  };
  await ctx.prisma.sellerProfile.update({ where: { sellerId: north.sellerId }, data: identity });
  const basket = await read();
  expect(basket.parts[0]?.items[0]?.checkoutSeller).toEqual(identity);
  expect(basket.parts[1]?.items[0]?.checkoutSeller?.legalName).toBe('Example Studio');
  expect(basket.calculation?.confirmed).toBe(false);
  expect(basket.calculation?.version).not.toBe(before.calculation?.version);
  const { body } = await ctx.http().get('/v1/public/shop/products?q=Comb').expect(200);
  expect(body.products[0].offers[0].checkoutSeller).toEqual(identity);
  const path = '/v1/public/locations/' + north.slug + '/products';
  expect((await ctx.http().get(path).expect(200)).body.products[0].checkoutSeller).toEqual(
    identity,
  );
  await ctx.prisma.seller.update({ where: { id: north.sellerId }, data: { status: 'pending' } });
  expect((await ctx.http().get(path).expect(200)).body.products[0]).not.toHaveProperty(
    'checkoutSeller',
  );
  expect(
    (await read()).parts.flatMap((p) => p.items.map((i) => i.checkoutSeller)),
  ).not.toContainEqual(identity);
});
