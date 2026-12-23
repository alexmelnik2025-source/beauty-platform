import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { importCatalog } from '../src/shop/catalog-import';
import { BaseApi } from '../src/shop/integrations/base-api';
import { SecretBox } from '../src/shop/integrations/secret-box';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const item = {
  key: 'clay-50',
  name: 'Clay · 50 ml',
  brand: 'Barber',
  category: 'styling',
  barcode: 'CLAY-50',
  ean: '0720171984953',
  priceGrosze: 9000,
  stock: 10,
  offer: true,
  inSalonShop: true,
  inMarketplace: true,
  sourceHandle: 'clay',
  image: null,
  ingredients: 'Aqua, Kaolin',
};
let ctx: TestContext;
let owner: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let base: string;
const run = (items: unknown[], dryRun = false) =>
  importCatalog(
    ctx.app,
    { items },
    {
      location: salon.slug,
      as: owner.email,
      dryRun,
    },
  );
const lookup = (q: string) =>
  ctx
    .http()
    .get(base + '/shop/catalog')
    .set(owner.auth)
    .query({ q });
const queue = () => ctx.prisma.$queryRaw`SELECT status, reason, ean FROM catalog_request`;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  salon = await createOrgWithLocation(ctx, owner, 'Barber');
  base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ product: { body_html: 'Clay' } }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('matches only catalogue codes, including UPC aliases and variants, within the caller’s location', async () => {
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'another@example.com'), 'Other');
  const card = await ctx.prisma.catalogProduct.create({
    data: {
      name: 'Clay',
      ean: item.ean,
      variantCodes: ['5060970031966'],
      createdByLocationId: other.locationId,
    },
  });
  await ctx.prisma.product.create({
    data: {
      name: 'Private name',
      locationId: other.locationId,
      barcode: '5901234123457',
      priceGrosze: 4200,
      catalogProductId: card.id,
    },
  });
  for (const [q, matchedEan] of [
    [item.ean, item.ean],
    [item.ean.slice(1), item.ean],
    ['5060970031966', '5060970031966'],
  ] as const) {
    const result = await lookup(q).expect(200);
    expect(result.body.products).toMatchObject([
      { id: card.id, matchedEan, offeredHere: null, editable: false },
    ]);
    expect(result.text).not.toContain('Private name');
  }
  expect((await lookup('5901234123457').expect(200)).body.products).toEqual([]);
  await lookup('0720171984954').expect(400);
  await ctx
    .http()
    .get(`/v1/organizations/${salon.orgId}/locations/${other.locationId}/shop/catalog`)
    .set(owner.auth)
    .query({ q: item.ean })
    .expect(404);
});

it.each([
  ['volume', { name: 'Clay · 100 ml' }],
  ['ingredients', { ingredients: 'Aqua, Alcohol' }],
  ['name', { name: 'Wax · 50 ml' }],
] as const)(
  'queues a conflicting %s once, without changing the offer or inventory',
  async (reason, patch) => {
    expect((await run([item])).skipped).toEqual([]);
    const before = await ctx.prisma.product.findFirstOrThrow();
    const conflict = { ...item, ...patch, stock: 1, priceGrosze: 500 };
    expect((await run([conflict], true)).skipped).toEqual([expect.stringContaining(reason)]);
    expect(await queue()).toEqual([]);
    for (let n = 0; n < 2; n++)
      expect((await run([conflict])).skipped).toEqual([expect.stringContaining(reason)]);
    expect(await queue()).toEqual([{ status: 'pending', reason, ean: item.ean }]);
    expect(await ctx.prisma.product.findMany()).toEqual([before]);
    expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([{ name: item.name }]);
    expect(await ctx.prisma.stockMovement.count()).toBe(1);
  },
);

it('does not let a grouped row overwrite the size of another EAN or attach a foreign code', async () => {
  const large = {
    ...item,
    name: 'Clay · 100 ml',
    key: 'large',
    barcode: 'LARGE',
    ean: '5060970031966',
  };
  expect((await run([item, large])).skipped).toEqual([]);
  const card = await ctx.prisma.catalogProduct.findFirstOrThrow();
  expect((await lookup(large.ean)).body.products).toMatchObject([
    { id: card.id, matchedEan: large.ean },
  ]);
  expect((await run([item, { ...large, name: 'Clay · 200 ml' }])).skipped).toEqual([
    expect.stringContaining('volume'),
  ]);
  expect(await ctx.prisma.product.count()).toBe(2);
  expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  expect(await queue()).toEqual([{ status: 'pending', reason: 'volume', ean: large.ean }]);
});

it('keeps manual fields, including both channel choices, through successive imports', async () => {
  await run([item]);
  const p = await ctx.prisma.product.findFirstOrThrow();
  const changes = {
    name: 'Local Clay',
    barcode: 'MY-CODE',
    priceGrosze: 5050,
    stockQuantity: 3,
    inSalonShop: false,
    inMarketplace: false,
  };
  await ctx
    .http()
    .patch(base + '/products/' + p.id)
    .set(owner.auth)
    .send(changes)
    .expect(200);
  await ctx
    .http()
    .patch(base + '/shop/catalog/' + p.catalogProductId)
    .set(owner.auth)
    .send({ description: 'Edited', category: 'other' })
    .expect(200);
  for (const stock of [3, 20]) expect((await run([{ ...item, stock }])).skipped).toEqual([]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ id: p.id, ...changes }]);
  expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
    { description: 'Edited', category: 'other' },
  ]);
  expect(await ctx.prisma.stockMovement.count()).toBe(2);
});

it('submits disputed and unknown scans on save without publishing or claiming a card', async () => {
  await ctx.prisma.catalogProduct.create({ data: { name: item.name, ean: item.ean } });
  for (const [ean, name] of [
    [item.ean, 'Clay 200 ml'],
    ['5060970031966', 'New'],
  ]) {
    const res = await ctx
      .http()
      .post(base + '/shop/catalog/form')
      .set(owner.auth)
      .send({ ean, name, status: 'active', priceGrosze: 1200 })
      .expect(409);
    expect(res.text).toContain('CATALOG_REVIEW');
  }
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  expect(await queue()).toEqual(
    expect.arrayContaining([
      { status: 'pending', reason: 'volume', ean: item.ean },
      { status: 'pending', reason: 'unknown', ean: '5060970031966' },
    ]),
  );
});

it('checks edits again after the Base read and keeps them on reimport, still updating untouched stock', async () => {
  const api = ctx.app.get(BaseApi);
  vi.spyOn(ctx.app.get(SecretBox), 'open').mockReturnValue('test');
  await ctx.prisma.shopIntegration.create({
    data: {
      provider: 'base',
      locationId: salon.locationId,
      tokenCiphertext: 'mock',
      tokenHint: 'mock',
      inventoryId: '1',
      warehouseId: 'bl_1',
      priceGroupId: '2',
    },
  });
  const path = base + '/shop/integrations/base';
  const product = {
    id: '3',
    name: item.name,
    ean: item.ean,
    sku: null,
    prices: { '2': 90 },
    stock: { bl_1: 10 },
    description: null,
    manufacturerId: null,
    imageUrls: [],
  };
  vi.spyOn(api, 'priceGroups').mockResolvedValue([{ id: '2', name: 'PL', currency: 'PLN' }]);
  vi.spyOn(api, 'productsData').mockImplementation(async () => [product]);
  const importBase = () =>
    ctx
      .http()
      .post(path + '/import')
      .set(owner.auth)
      .send({ items: [{ externalId: '3', online: true }] });
  await importBase().expect(200);
  const p = await ctx.prisma.product.findFirstOrThrow();
  const manual = {
    name: 'Local clay',
    priceGrosze: 7000,
    inSalonShop: false,
    inMarketplace: false,
  };
  vi.spyOn(api, 'listProducts').mockImplementation(async () => {
    await ctx
      .http()
      .patch(base + '/products/' + p.id)
      .set(owner.auth)
      .send(manual)
      .expect(200);
    return [{ ...product, prices: { '2': 80 }, stock: { bl_1: 5 } }];
  });
  await ctx
    .http()
    .post(path + '/sync')
    .set(owner.auth)
    .expect(200);
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ ...manual, stockQuantity: 5 }]);
  await ctx
    .http()
    .patch(base + '/products/' + p.id)
    .set(owner.auth)
    .send({ stockQuantity: 1 })
    .expect(200);
  await importBase().expect(200);
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ ...manual, stockQuantity: 1 }]);
  product.name = 'Clay 250 ml';
  await importBase().expect(409);
  expect(await queue()).toEqual([{ status: 'pending', reason: 'volume', ean: item.ean }]);
});

it('compares equivalent sizes and retains an INCI across a sparse, card-only import', async () => {
  const row = { ...item, offer: false, name: 'Clay', volume: '0,05 l' };
  expect((await run([row])).skipped).toEqual([]);
  const sparse = { ...row, ingredients: undefined, volume: undefined, volumeMl: 50 };
  expect((await run([sparse])).skipped).toEqual([]);
  expect((await run([{ ...sparse, inci: 'Aqua, Glycerin' }])).skipped).toEqual([
    expect.stringContaining('ingredients'),
  ]);
  expect((await run([{ ...sparse, volumeMl: 75 }])).skipped).toEqual([
    expect.stringContaining('volume'),
  ]);
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await queue()).toHaveLength(2);
});

it('does not silently choose a primary over a variant with the same code', async () => {
  await ctx.prisma.catalogProduct.createMany({
    data: [
      { name: 'Clay', ean: item.ean },
      { name: 'Cream', variantCodes: [item.ean] },
    ],
  });
  expect((await lookup(item.ean)).body.products).toHaveLength(2);
  expect((await run([item])).skipped).toEqual([expect.stringContaining('ambiguous')]);
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await queue()).toEqual([{ status: 'pending', reason: 'ambiguous', ean: item.ean }]);
});

it('keeps a changed Market flag without freezing the stock or the price', async () => {
  await run([item]);
  const p = await ctx.prisma.product.findFirstOrThrow();
  await ctx
    .http()
    .patch(base + '/products/' + p.id)
    .set(owner.auth)
    .send({ inMarketplace: false })
    .expect(200);
  expect((await run([{ ...item, stock: 5, priceGrosze: 6500 }])).skipped).toEqual([]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    {
      id: p.id,
      stockQuantity: 5,
      priceGrosze: 6500,
      inSalonShop: true,
      inMarketplace: false,
    },
  ]);
});

it('reviews the collision even when another key already uses the barcode', async () => {
  await run([item]);
  expect((await run([{ ...item, key: 'clay-new', name: 'Clay 100 ml' }])).skipped).toEqual([
    expect.stringContaining('volume'),
  ]);
  expect(await queue()).toEqual([{ status: 'pending', reason: 'volume', ean: item.ean }]);
  expect(await ctx.prisma.product.count()).toBe(1);
});

it('keeps a rejected sibling out of the verified variant codes', async () => {
  await ctx.prisma.catalogProduct.create({ data: { name: 'Wax', ean: '5060970031966' } });
  const result = await run([
    item,
    { ...item, key: 'clay-100', name: 'Clay 100 ml', ean: '5060970031966', barcode: 'LARGE' },
  ]);
  expect(result.skipped).toEqual([expect.stringContaining('different_card')]);
  expect(await ctx.prisma.catalogProduct.findUnique({ where: { ean: item.ean } })).toMatchObject({
    variantCodes: [item.ean],
  });
  expect(await ctx.prisma.product.count()).toBe(1);
});

it('keeps literal legacy codes searchable without accepting them as GTINs for import or alias lookup', async () => {
  const legacy = '0720171984954';
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Legacy', ean: legacy } });
  await ctx.prisma.catalogProduct.create({ data: { name: 'Wrong ' + legacy } });
  expect((await lookup(legacy).expect(200)).body.products).toMatchObject([{ id: card.id }]);
  await lookup(legacy.slice(1)).expect(400);
  expect((await run([{ ...item, ean: legacy }])).skipped).toEqual([
    expect.stringContaining('Неверный EAN'),
  ]);
  expect(await ctx.prisma.product.count()).toBe(0);
});
