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
let ctx: TestContext, owner: SignedInUser, base: string, locationId: string, slug: string;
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
  ({ locationId, slug } = salon);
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
    { variantLabel: '50 ml', available: false, priceGrosze: 9000, compareAtPriceGrosze: 12000 },
  ]);
  expect(list.products[0]).not.toHaveProperty('compareAtPriceGrosze');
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
      /purchasePrice|margin|stockQuantity|sku|supplier|draftData/i,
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
