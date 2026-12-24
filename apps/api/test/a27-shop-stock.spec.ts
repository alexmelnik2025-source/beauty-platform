import type { ShopStock } from '../../shared/shopStock';
import type { shopStock } from '../src/shop/shop-stock';
import { afterAll, beforeAll, beforeEach, expect, expectTypeOf, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { verifiedSeller } from './seller-fixture';
import { dossier } from './cosmetics-fixture';

let ctx: TestContext, owner: SignedInUser;
let stock: string,
  product: string,
  salon: string,
  cardId: string,
  productId: string,
  locationId: string,
  compliance: string;
const market = '/v1/public/shop/products';
const read = () =>
  ctx
    .http()
    .get(stock)
    .set(owner.auth)
    .expect(200)
    .then((r) => r.body);
const write = (version: string, data: object) =>
  ctx
    .http()
    .patch(stock)
    .set(owner.auth)
    .send({ version, ...data });
const add = {
  action: 'add',
  code: 'L27',
  manufacturer: 'Lab',
  expiresOn: null,
  paoMonths: 6,
  quantity: 2,
};

beforeAll(async () => {
  expectTypeOf<Awaited<ReturnType<typeof shopStock>>>().toMatchTypeOf<ShopStock>();
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'shop@example.org');
  const org = await createOrgWithLocation(ctx, owner, 'Salon');
  locationId = org.locationId;
  const base = '/v1/organizations/' + org.orgId + '/locations/' + locationId;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true },
  });
  const seller = await verifiedSeller(ctx, locationId, owner.userId);
  cardId = (
    await ctx.prisma.catalogProduct.create({ data: { name: 'A27 comb', category: 'tools' } })
  ).id;
  productId = (
    await ctx
      .http()
      .post(base + '/products')
      .set(owner.auth)
      .send({
        name: 'A27 comb',
        catalogProductId: cardId,
        priceGrosze: 2500,
        purchasePriceGrosze: 1379,
        stockQuantity: 3,
        inSalonShop: true,
        inMarketplace: true,
      })
      .expect(201)
  ).body.id;
  stock = base + '/shop/stock/products/' + productId;
  product = base + '/products/' + productId;
  salon = '/v1/public/locations/' + org.slug + '/products';
  compliance =
    '/v1/organizations/' +
    org.orgId +
    '/sellers/' +
    seller.id +
    '/offers/' +
    productId +
    '/compliance';
});

async function channels(priceGrosze: number, available: boolean, original?: number, listed = true) {
  const page = (await ctx.http().get(salon).expect(200)).body;
  const detail = (
    await ctx
      .http()
      .get(market + '/' + cardId)
      .expect(200)
  ).body;
  const list = (await ctx.http().get(market).query({ q: 'A27 comb' }).expect(200)).body;
  for (const body of [page, detail, list]) {
    expect(JSON.stringify(body)).not.toMatch(
      /purchasePrice|unitCost|:1379[,}]|stockQuantity|manufacturer|lotId|supplier/,
    );
  }
  expect(list.total).toBe(listed ? 1 : 0);
  expect(detail.fromPriceGrosze).toBe(priceGrosze);
  const offers = [page.products[0], detail.offers[0]];
  if (listed) {
    expect(list.products[0].fromPriceGrosze).toBe(priceGrosze);
    offers.push(list.products[0].offers[0]);
  }
  for (const offer of offers) {
    expect(offer).toMatchObject({ priceGrosze, available });
    expect(offer.compareAtPriceGrosze).toBe(original);
  }
}

it('shares price, promotion and physical stock across the salon, Market listing and detail without cost', async () => {
  await channels(2500, true);
  await ctx.http().patch(product).set(owner.auth).send({ priceGrosze: 3000 }).expect(200);
  await channels(3000, true);
  const { version } = await read();
  await write(version, { action: 'promotion', priceGrosze: 3000 }).expect(400);
  const first = await write(version, { action: 'promotion', priceGrosze: 2199 }).expect(200);
  await channels(2199, true, 3000);
  await write(version, { action: 'promotion', priceGrosze: 1000 }).expect(409);
  await write(first.body.version, { action: 'promotion', priceGrosze: 1999 }).expect(200);
  await ctx.http().patch(product).set(owner.auth).send({ stockQuantity: 0 }).expect(200);
  await channels(1999, false, 3000, false);
  await ctx
    .http()
    .post(product + '/restock')
    .set(owner.auth)
    .send({ quantity: 1 })
    .expect(200);
  await channels(1999, true, 3000);
  await write((await read()).version, { action: 'promotion', priceGrosze: null }).expect(200);
  await channels(3000, true);
  expect(await ctx.prisma.product.findUnique({ where: { id: productId } })).toMatchObject({
    purchasePriceGrosze: 1379,
    compareAtPriceGrosze: null,
  });
});

it('counts only physical pieces, serializes LOT edits and keeps approval separate', async () => {
  const start = await read();
  expect(start).toMatchObject({ stockQuantity: 3, free: 3, held: 0, pending: 3, lots: [] });
  await write(start.version, { ...add, paoMonths: null }).expect(400);
  await write(start.version, { ...add, quantity: 4 }).expect(409);
  const responses = await Promise.all([write(start.version, add), write(start.version, add)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const split = await read();
  expect(split).toMatchObject({
    pending: 1,
    free: 3,
    lots: [{ code: 'L27', quantity: 2, status: 'unchecked' }],
  });
  await write(split.version, { ...add, paoMonths: 12 }).expect(409);
  const lotId = split.lots[0].id;
  const counted = await write(split.version, { action: 'count', lotId, quantity: 1 }).expect(200);
  expect(counted.body).toMatchObject({ pending: 2, free: 3, lots: [{ quantity: 1 }] });
  const second = await write(counted.body.version, {
    ...add,
    code: 'L28',
    expiresOn: '2099-12-31',
    paoMonths: null,
  }).expect(200);
  expect(second.body.pending).toBe(0);
  expect(second.body.lots).toHaveLength(2);
  const submit = await ctx
    .http()
    .post(compliance)
    .set(owner.auth)
    .send({ lotId, country: 'PL', version: 0, dossier })
    .expect(201);
  expect((await read()).lots.find((lot: { id: string }) => lot.id === lotId).status).toBe(
    'pending',
  );
  const order = await ctx.prisma.shopOrder.create({
    data: {
      locationId,
      tokenHash: 'test-a27',
      name: 'Client',
      email: 'client@example.org',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 0,
      totalGrosze: 2500,
      items: {
        create: {
          productId,
          quantity: 1,
          name: 'A27 comb',
          unitPriceGrosze: 2500,
          lotAllocations: { create: { complianceId: submit.body.id, quantity: 1 } },
        },
      },
    },
  });
  expect(await read()).toMatchObject({ held: 1, free: 2, pending: 0 });
  expect((await read()).lots).toContainEqual(expect.objectContaining({ id: lotId, held: 1 }));
  await write(second.body.version, { action: 'count', lotId, quantity: 0 }).expect(409);
  await ctx.prisma.shopOrderItem.updateMany({
    where: { orderId: order.id },
    data: { quantity: 3 },
  });
  expect(await read()).toMatchObject({ held: 3, free: 0 });
  await channels(2500, false);
  await ctx.prisma.shopOrder.update({ where: { id: order.id }, data: { status: 'cancelled' } });
  expect(await read()).toMatchObject({ held: 0, free: 3 });
  await channels(2500, true);
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { recalledAt: new Date() } });
  expect((await read()).lots).toContainEqual(
    expect.objectContaining({ id: lotId, held: 0, status: 'recalled' }),
  );
});

it('protects the private editor and distinguishes untracked stock from zero', async () => {
  await ctx.http().get(stock).expect(401);
  const other = await signUp(ctx, 'another@example.org');
  await ctx.http().get(stock).set(other.auth).expect(404);
  await ctx.http().patch(product).set(owner.auth).send({ stockQuantity: null }).expect(200);
  const untracked = await read();
  expect(untracked).toMatchObject({ pending: null, free: null, canAssign: false });
  await write(untracked.version, add).expect(409);
  await write(untracked.version, {
    action: 'promotion',
    priceGrosze: 500,
    purchasePriceGrosze: 1,
  }).expect(400);
});

it('denies stock reads and writes to staff assigned to this location without manageShop', async () => {
  const staff = await signUp(ctx, 'staff@example.org');
  const { organizationId } = await ctx.prisma.location.findUniqueOrThrow({
    where: { id: locationId },
  });
  await ctx.prisma.membership.create({
    data: {
      organizationId,
      userId: staff.userId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  const before = await read();
  await ctx.http().get(stock).set(staff.auth).expect(403);
  for (const data of [add, { action: 'promotion', priceGrosze: 1999 }])
    await ctx
      .http()
      .patch(stock)
      .set(staff.auth)
      .send({ ...data, version: before.version })
      .expect(403);
  expect(await read()).toEqual(before);
});

it('corrects expiry per offer without blocking another seller or bypassing a shared recall', async () => {
  const first = (await write((await read()).version, add).expect(200)).body;
  const lotId = first.lots[0].id;
  const other = await signUp(ctx, 'second@example.org');
  const org = await createOrgWithLocation(ctx, other, 'Second');
  await verifiedSeller(ctx, org.locationId, other.userId);
  const base = '/v1/organizations/' + org.orgId + '/locations/' + org.locationId;
  const item = await ctx
    .http()
    .post(base + '/products')
    .set(other.auth)
    .send({ name: 'Comb', catalogProductId: cardId, priceGrosze: 1500, stockQuantity: 3 })
    .expect(201);
  const path = base + '/shop/stock/products/' + item.body.id;
  const readOther = async () => (await ctx.http().get(path).set(other.auth).expect(200)).body;
  const correction = { action: 'label', lotId, expiresOn: '2099-12-31', paoMonths: null };
  const { version } = await readOther();
  await ctx
    .http()
    .patch(path)
    .set(other.auth)
    .send({ ...correction, version })
    .expect(404);
  const second = (
    await ctx
      .http()
      .patch(path)
      .set(other.auth)
      .send({ ...add, paoMonths: 12, version })
      .expect(200)
  ).body;
  expect(second.lots).toMatchObject([{ id: lotId, paoMonths: 12, expiresOn: null }]);
  await write(first.version, { ...correction, expiresOn: null }).expect(400);
  const corrected = (await write(first.version, correction).expect(200)).body;
  expect(corrected).toMatchObject({
    pending: 1,
    lots: [{ id: lotId, expiresOn: correction.expiresOn, paoMonths: null, quantity: 2 }],
  });
  await write(first.version, { ...correction, paoMonths: 6 }).expect(409);
  expect(await readOther()).toEqual(second);
  await ctx
    .http()
    .patch(path)
    .set(other.auth)
    .send({ ...correction, expiresOn: null, paoMonths: 9, version: second.version })
    .expect(200);
  expect(await read()).toEqual(corrected);
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { recalledAt: new Date() } });
  expect((await read()).lots[0].status).toBe('recalled');
  expect((await readOther()).lots[0]).toMatchObject({ status: 'recalled', paoMonths: 9 });
});
