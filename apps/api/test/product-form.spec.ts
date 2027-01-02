import { verifiedSeller } from './seller-fixture';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, it, expect } from 'vitest';
import {
  createTestApp,
  createOrgWithLocation,
  resetState,
  signUp,
  LEGAL_TEXTS,
  type TestContext,
  type SignedInUser,
} from './helpers';
import { sampleImage } from './profile-image';
let ctx: TestContext,
  owner: SignedInUser,
  base: string,
  orgId: string,
  locationId: string,
  slug: string;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'pf1@example.org');
  const salon = await createOrgWithLocation(ctx, owner, 'Test studio');
  ({ orgId, locationId, slug } = salon);
  base = '/v1/organizations/' + salon.orgId + '/locations/' + locationId;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { onlineBookingEnabled: true, ...LEGAL_TEXTS },
  });
});
const save = (data: object) =>
  ctx
    .http()
    .post(base + '/shop/catalog/form')
    .set(owner.auth)
    .send(data);
const shop = () =>
  ctx
    .http()
    .get('/v1/public/locations/' + slug + '/products')
    .expect(200);
const variants = [
  {
    label: '50 ml',
    sku: 'A',
    priceGrosze: 9000,
    stockQuantity: 0,
    purchasePriceGrosze: 5000,
    ean: '5060970031966',
  },
  {
    label: '100 ml',
    sku: 'B',
    priceGrosze: 12000,
    stockQuantity: 1,
    purchasePriceGrosze: 6600,
    ean: '5060970031959',
  },
];
const data = {
  name: 'Clay',
  status: 'active',
  productType: 'Clay',
  inSalonShop: true,
  compareAtPriceGrosze: 12000,
  variants,
};
it('keeps drafts private and publishes a single card with independent stock and prices', async () => {
  const draft = await save({ ...data, status: 'draft' }).expect(201);
  const draftId = draft.body.ids[0];
  expect((await shop()).body.products).toEqual([]);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  expect(
    (
      await ctx
        .http()
        .get(base + '/products')
        .set(owner.auth)
    ).body.products,
  ).toEqual([]);
  const settings = await ctx
    .http()
    .get(base + '/shop/catalog/form')
    .set(owner.auth)
    .expect(200);
  expect(settings.body.drafts).toMatchObject([{ draftId, variants }]);
  await ctx
    .http()
    .patch(base + '/products/' + draftId)
    .set(owner.auth)
    .send({ active: true, inSalonShop: true })
    .expect(404);
  await save({ ...data, draftId, inMarketplace: true }).expect(403);
  await save({ ...data, draftId, courier: true, weightGrams: 100 }).expect(403);
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { marketVerified: true, shopFulfillment: ['shipping', 'pickup_at_salon'] },
  });
  const result = await save({
    ...data,
    draftId,
    inMarketplace: true,
    courier: true,
    weightGrams: 120,
  }).expect(201);
  expect(result.body.ids[0]).toBe(draftId);
  expect(
    await ctx.prisma.product.findMany({ where: { locationId }, orderBy: { priceGrosze: 'asc' } }),
  ).toMatchObject([
    {
      country: 'PL',
      currency: 'PLN',
      priceGrosze: 9000,
      compareAtPriceGrosze: 12000,
      purchasePriceGrosze: 5000,
    },
    { country: 'PL', currency: 'PLN', priceGrosze: 12000 },
  ]);
  await save({ ...data, draftId }).expect(404);
  const list = (await shop()).body;
  expect(list.products).toMatchObject([
    { variantLabel: '100 ml', available: true, priceGrosze: 12000 },
    { variantLabel: '50 ml', available: false, priceGrosze: 9000 },
  ]);
  for (const offer of list.products) {
    expect(offer).not.toHaveProperty('compareAtPriceGrosze');
    expect(offer).not.toHaveProperty('lowestPrice30dGrosze');
  }
  await verifiedSeller(ctx, locationId, owner.userId);
  const market = (await ctx.http().get('/v1/public/shop/products').expect(200)).body;
  expect(market.products).toMatchObject([
    {
      fromPriceGrosze: 12000,
      offers: [
        { productId: result.body.ids[1], variantLabel: '100 ml' },
        { productId: draftId, variantLabel: '50 ml' },
      ],
    },
  ]);
  for (const publicBody of [list, market])
    expect(JSON.stringify(publicBody)).not.toMatch(
      /purchasePrice|margin|stockQuantity|sku|supplier|draftData|compareAtPrice|lowestPrice30d/i,
    );
  const inventory = await ctx
    .http()
    .get(base + '/products')
    .set(owner.auth)
    .expect(200);
  expect(inventory.body.products).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: draftId,
        weightGrams: 120,
        sku: 'A',
        stockQuantity: 0,
        barcode: variants[0]!.ean,
      }),
    ]),
  );
  for (const v of variants) {
    const found = await ctx
      .http()
      .get(base + '/shop/catalog')
      .set(owner.auth)
      .query({ q: v.ean })
      .expect(200);
    expect(found.body.products).toMatchObject([{ name: 'Clay', productType: 'Clay' }]);
  }
});
it('rolls back a duplicate EAN and creates one stock row when no size was entered', async () => {
  await save({
    ...data,
    variants: [variants[0], { ...variants[1], ean: variants[0]!.ean }],
  }).expect(409);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  expect(await ctx.prisma.product.count()).toBe(0);
  const product = await save({ ...data, variants: [], priceGrosze: 400 }).expect(201);
  expect(product.body.ids).toHaveLength(1);
  expect((await shop()).body.products).toMatchObject([
    { id: product.body.ids[0], priceGrosze: 400 },
  ]);
});
it('keeps staged photos private, then exposes only the ordered gallery and variant image', async () => {
  const ids: string[] = [];
  for (const width of [16, 8]) {
    const upload = await ctx
      .http()
      .post(base + '/shop/catalog/form/photos')
      .set(owner.auth)
      .set('Content-Type', 'image/png')
      .send(await sampleImage('png', width))
      .expect(201);
    ids.unshift(upload.body.id);
    await ctx.http().get(upload.body.url).expect(404);
  }
  await save({ ...data, photoIds: Array(7).fill(ids[0]) }).expect(400);
  await save({
    ...data,
    photoIds: ids,
    variants: [variants[0], { ...variants[1], photoId: ids[1] }],
  }).expect(201);
  const list = (await shop()).body;
  expect(list.products).toMatchObject([
    { photoIds: ids, photoId: ids[1] },
    { photoIds: ids, photoId: ids[0] },
  ]);
  const img = await ctx
    .http()
    .get('/v1/public/photos/' + ids[1])
    .expect(200);
  expect(await sharp(img.body).metadata()).toMatchObject({
    width: 1200,
    height: 1200,
    format: 'jpeg',
  });
  expect(
    (
      await ctx
        .http()
        .get(base + '/photos')
        .set(owner.auth)
    ).body,
  ).toEqual([]);
});
it('applies the additive migration to an existing stock row without changing its ID or data', async () => {
  const sql = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261217161000_product_variants/migration.sql'),
    'utf8',
  );
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('CREATE SCHEMA pf1_fixture');
    await tx.$executeRawUnsafe('SET LOCAL search_path TO pf1_fixture');
    for (const name of ['location', 'catalog_product', 'photo'])
      await tx.$executeRawUnsafe('CREATE TABLE ' + name + ' (id uuid primary key)');
    await tx.$executeRawUnsafe(
      'CREATE TABLE product (id int primary key, active boolean, price_grosze int,stock_quantity int,barcode text)',
    );
    await tx.$executeRawUnsafe("INSERT INTO product VALUES (9,true,1250,7,'ABC')");
    for (const statement of sql.split(';').filter((s) => s.trim()))
      await tx.$executeRawUnsafe(statement);
    expect(
      await tx.$queryRaw`SELECT id,active,price_grosze,stock_quantity,barcode,status::text,variant_label FROM product`,
    ).toEqual([
      {
        id: 9,
        active: true,
        price_grosze: 1250,
        stock_quantity: 7,
        barcode: 'ABC',
        status: 'active',
        variant_label: null,
      },
    ]);
    await tx.$executeRawUnsafe('DROP SCHEMA pf1_fixture CASCADE');
  });
});

async function member(role: 'manager' | 'staff') {
  const user = await signUp(ctx, role + '@example.org');
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role,
      locations: { create: { locationId } },
    },
  });
  return user;
}

it('keeps the first concurrent edit and rejects publication from the stale copy', async () => {
  const manager = await member('manager');
  const draft = await save({ name: 'Clay', status: 'draft', priceGrosze: 100 }).expect(201);
  const draftId = draft.body.ids[0];
  const read = async (user: SignedInUser) =>
    (
      await ctx
        .http()
        .get(base + '/shop/catalog/form')
        .set(user.auth)
        .expect(200)
    ).body.drafts[0];
  const users = [owner, manager];
  const copies = await Promise.all(users.map(read));
  const results = await Promise.all(
    users.map((user, i) =>
      ctx
        .http()
        .post(base + '/shop/catalog/form')
        .set(user.auth)
        .send({ ...copies[i], priceGrosze: 200 + i }),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const winner = results.findIndex((r) => r.status === 201);
  await save({ ...copies[0], status: 'active' }).expect(409);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  const current = await read(owner);
  expect(current).toMatchObject({ draftId, priceGrosze: 200 + winner });
  await save({ ...current, status: 'active' }).expect(201);
});

it('denies staff and foreign draft IDs and scopes shared offers and barcodes to the salon', async () => {
  const staff = await member('staff');
  const item = { name: 'Clay', status: 'active', priceGrosze: 100, barcode: 'CL-01' };
  await ctx
    .http()
    .post(base + '/shop/catalog/form')
    .set(staff.auth)
    .send(item)
    .expect(403);
  const other = await signUp(ctx, 'second@example.org');
  const salon = await createOrgWithLocation(ctx, other, 'Other studio');
  const path =
    '/v1/organizations/' + salon.orgId + '/locations/' + salon.locationId + '/shop/catalog/form';
  const saveOther = (body: object) => ctx.http().post(path).set(other.auth).send(body);
  const draftId = (await saveOther({ ...item, status: 'draft' }).expect(201)).body.ids[0];
  const before = await ctx.prisma.product.findUniqueOrThrow({ where: { id: draftId } });
  await save({ ...item, draftId }).expect(404);
  await save({ ...item, draftId, status: 'draft' }).expect(404);
  expect(await ctx.prisma.product.findMany()).toEqual([before]);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  await saveOther({ ...item, draftId }).expect(201);
  const original = await ctx.prisma.product.findUniqueOrThrow({ where: { id: draftId } });
  const catalogProductId = original.catalogProductId!;
  const card = await ctx.prisma.catalogProduct.findUniqueOrThrow({
    where: { id: catalogProductId },
  });
  await save({ ...item, catalogProductId, name: 'Changed', priceGrosze: 250 }).expect(201);
  await save({ ...item, name: 'Other', barcode: 'cl- 01' }).expect(409);
  expect(await ctx.prisma.catalogProduct.findMany()).toEqual([card]);
  expect(await ctx.prisma.product.findUnique({ where: { id: draftId } })).toEqual(original);
  expect(await ctx.prisma.product.findMany({ where: { locationId } })).toMatchObject([
    { catalogProductId, priceGrosze: 250, barcode: item.barcode, name: item.name },
  ]);
});

it('validates names and whole minor units and preserves zero and below-cost prices', async () => {
  const item = { name: '<b>Clay</b>', status: 'active', priceGrosze: 1, purchasePriceGrosze: 2 };
  for (const name of [' ', 'x'.repeat(300)]) await save({ ...item, name }).expect(400);
  for (const priceGrosze of [9999999999, 1.1]) await save({ ...item, priceGrosze }).expect(400);
  for (const priceGrosze of [0, 1]) {
    const id = (await save({ ...item, priceGrosze }).expect(201)).body.ids[0];
    expect(await ctx.prisma.product.findUnique({ where: { id } })).toMatchObject({
      name: item.name,
      priceGrosze,
      purchasePriceGrosze: 2,
    });
  }
});
