import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { importCatalog } from '../src/shop/catalog-import';
import { BaseApi } from '../src/shop/integrations/base-api';
import { SecretBox } from '../src/shop/integrations/secret-box';
import {
  createOrgWithLocation,
  createTestApp,
  openPanel,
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

it('reviews disputed codes and unknown scans against a selected card without publishing', async () => {
  const card = await ctx.prisma.catalogProduct.create({ data: { name: item.name, ean: item.ean } });
  for (const [ean, name] of [
    [item.ean, 'Clay 200 ml'],
    ['5060970031966', 'New'],
  ]) {
    const res = await ctx
      .http()
      .post(base + '/shop/catalog/form')
      .set(owner.auth)
      .send({
        ean,
        name,
        status: 'active',
        priceGrosze: 1200,
        catalogProductId: ean === item.ean ? undefined : card.id,
      })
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

it('publishes a new EAN on one new card and rejects a bad digit or a duplicate', async () => {
  const save = (ean: string) =>
    ctx
      .http()
      .post(base + '/shop/catalog/form')
      .set(owner.auth)
      .send({ ean, name: item.name, status: 'active', priceGrosze: 1200 });
  await save('0720171984954').expect(400);
  const { body } = await save(item.ean).expect(201);
  await save(item.ean.slice(1)).expect(409);
  const cards = await ctx.prisma.catalogProduct.findMany();
  expect(cards).toMatchObject([{ ean: item.ean, createdByLocationId: salon.locationId }]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    { id: body.ids[0], barcode: item.ean, catalogProductId: cards[0]!.id },
  ]);
  expect(await queue()).toEqual([]);
});

async function configureBase() {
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
  return { api, path, product, importBase };
}

it('N88 renews a renamed Base offer, keeps both names and lists only the pending name dispute', async () => {
  const { api, path, product, importBase } = await configureBase();
  vi.spyOn(api, 'listProducts').mockImplementation(async () => [product]);
  const list = async () =>
    (
      await ctx
        .http()
        .get(path + '/products')
        .set(owner.auth)
        .expect(200)
    ).body.products[0];
  await importBase().expect(200);
  const original = await ctx.prisma.product.findFirstOrThrow();
  product.name = 'Soft clay 50 ml';
  product.prices['2'] = 68.45;
  product.stock.bl_1 = 4;
  const sync = await ctx
    .http()
    .post(path + '/sync')
    .set(owner.auth)
    .expect(200);
  expect(sync.body).toMatchObject({ changed: 1, missing: 0, errorCode: null });
  const read = () =>
    ctx.prisma.product.findUniqueOrThrow({
      where: { id: original.id },
      include: { catalogProduct: true },
    });
  expect(await read()).toMatchObject({
    name: item.name,
    catalogProduct: { name: item.name },
    priceGrosze: 6845,
    stockQuantity: 4,
  });
  expect(await list()).toMatchObject({ name: product.name, nameReviewPending: true, stock: 4 });

  product.prices['2'] = 59;
  Object.assign(product, { stock: { bl_2: 12 } });
  expect((await importBase().expect(200)).body).toMatchObject({ updated: 1, skipped: [] });
  expect(await read()).toMatchObject({
    name: item.name,
    catalogProductId: original.catalogProductId,
    priceGrosze: 5900,
    stockQuantity: 0,
  });
  expect(await list()).toMatchObject({ stock: 0, nameReviewPending: true });
  expect(await queue()).toEqual([{ status: 'pending', reason: 'name', ean: item.ean }]);
  product.name = item.name;
  expect((await list()).nameReviewPending).toBeFalsy();
});

it('N88 does not treat another variant of the same card as a rename', async () => {
  const { api, path, product, importBase } = await configureBase();
  await importBase().expect(200);
  const original = await ctx.prisma.product.findFirstOrThrow();
  product.ean = '5060970031966';
  product.name = 'Soft clay 50 ml';
  product.prices['2'] = 35;
  product.stock.bl_1 = 2;
  await ctx.prisma.catalogProduct.update({
    where: { id: original.catalogProductId! },
    data: { variantCodes: [product.ean] },
  });
  vi.spyOn(api, 'listProducts').mockResolvedValue([product]);
  const sync = await ctx
    .http()
    .post(path + '/sync')
    .set(owner.auth)
    .expect(200);
  expect(sync.body).toMatchObject({ changed: 0, errorCode: null });
  expect((await importBase().expect(200)).body.skipped).toEqual([
    { externalId: product.id, reason: 'CATALOG_REVIEW' },
  ]);
  expect(await ctx.prisma.product.findFirstOrThrow()).toEqual(original);
});

it('N88 counts a missing warehouse as zero on first import and sync', async () => {
  const { api, path, product, importBase } = await configureBase();
  Object.assign(product, { stock: {} });
  await importBase().expect(200);
  expect(await ctx.prisma.product.findFirstOrThrow()).toMatchObject({ stockQuantity: 0 });
  product.stock.bl_1 = 6;
  await importBase().expect(200);
  vi.spyOn(api, 'listProducts').mockResolvedValue([{ ...product, stock: { bl_2: 15 } }]);
  await ctx
    .http()
    .post(path + '/sync')
    .set(owner.auth)
    .expect(200);
  expect(await ctx.prisma.product.findFirstOrThrow()).toMatchObject({ stockQuantity: 0 });
  expect(await ctx.prisma.stockMovement.findFirst({ where: { change: -6 } })).toMatchObject({
    quantityAfter: 0,
  });
});

it('skips a bad check digit from both sources even when a legacy card has that code', async () => {
  const { product, importBase } = await configureBase();
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.com'), 'Other');
  product.ean = '0720171984954';
  const legacy = await ctx.prisma.catalogProduct.create({
    data: { name: item.name, ean: product.ean, createdByLocationId: other.locationId },
  });
  expect((await importBase().expect(200)).body).toMatchObject({
    created: 0,
    updated: 0,
    skipped: [{ externalId: product.id, reason: 'INVALID_EAN' }],
  });
  const path = base + '/shop/integrations/feed';
  const { body } = await ctx
    .http()
    .post(path)
    .set(owner.auth)
    .set('Content-Type', 'text/csv')
    .send(`SKU;Name;EAN;Price\nA;Clay;${product.ean};12\nB;Oil;96385074;25`)
    .expect(201);
  expect(body.products[0]).toMatchObject({ catalogProductId: null, importedProductId: null });
  const result = await ctx
    .http()
    .post(path + '/' + body.feedId + '/import')
    .set(owner.auth)
    .send({ items: [{ key: 'A' }, { key: 'B' }] })
    .expect(200);
  expect(result.body).toMatchObject({
    created: 1,
    cardsCreated: 1,
    skipped: [{ key: 'A', reason: 'INVALID_EAN' }],
  });
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ barcode: '96385074' }]);
  expect(await ctx.prisma.catalogProduct.findUnique({ where: { id: legacy.id } })).toEqual(legacy);
  expect(await queue()).toEqual([]);
});

it.each(['Base', 'file'])('reuses one stock row across sources starting with %s', async (first) => {
  const { importBase, api, product, path } = await configureBase();
  vi.spyOn(api, 'listProducts').mockResolvedValue([product]);
  const feed = base + '/shop/integrations/feed';
  const preview = () =>
    ctx
      .http()
      .post(feed)
      .set(owner.auth)
      .set('Content-Type', 'text/csv')
      .send(`SKU;Name;EAN;Price;Stock\nA;${item.name};${item.ean.slice(1)};80;4`)
      .expect(201);
  const file = async () => {
    const { body } = await preview();
    return ctx
      .http()
      .post(feed + '/' + body.feedId + '/import')
      .set(owner.auth)
      .send({ items: [{ key: 'A' }] })
      .expect(200);
  };
  const fromBase = () => importBase().expect(200);
  const [start, repeat] = first === 'Base' ? [fromBase, file] : [file, fromBase];
  expect((await start()).body.created).toBe(1);
  const original = await ctx.prisma.product.findFirstOrThrow();
  const next =
    first === 'Base'
      ? await preview()
      : await ctx
          .http()
          .get(path + '/products')
          .set(owner.auth)
          .expect(200);
  expect(next.body.products[0]).toMatchObject({
    importedProductId: original.id,
    catalogProductId: original.catalogProductId,
  });
  for (let n = 0; n < 2; n++)
    expect((await repeat()).body).toMatchObject({
      created: 0,
      updated: 1,
      cardsCreated: 0,
      skipped: [],
    });
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    {
      id: original.id,
      externalRef: 'base:1:3',
      catalogProductId: original.catalogProductId,
      stockQuantity: first === 'Base' ? 4 : 10,
      priceGrosze: first === 'Base' ? 8000 : 9000,
    },
  ]);
  expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  expect(await ctx.prisma.stockMovement.count()).toBe(2);
});

it('checks edits again after the Base read and keeps them on reimport, still updating untouched stock', async () => {
  const { api, path, product, importBase } = await configureBase();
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
  const refused = await importBase().expect(200);
  expect(refused.body).toMatchObject({
    created: 0,
    updated: 0,
    skipped: [{ reason: 'CATALOG_REVIEW' }],
  });
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ ...manual, stockQuantity: 1 }]);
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

async function baseSync() {
  const { api, path, product, importBase } = await configureBase();
  const list = vi.spyOn(api, 'listProducts');
  async function sync(stock: number | null, price = 90) {
    // Simulate the next sync interval without sleeping.
    await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
    // A real deletion is absent both from the list and from a lookup by id.
    if (stock === null) vi.mocked(api.productsData).mockResolvedValueOnce([]);
    list.mockResolvedValueOnce(
      stock === null ? [] : [{ ...product, prices: { '2': price }, stock: { bl_1: stock } }],
    );
    const { body } = await ctx
      .http()
      .post(path + '/sync')
      .set(owner.auth)
      .expect(200);
    expect(body).toMatchObject({ checked: 1, missing: stock === null ? 1 : 0, errorCode: null });
    return body;
  }
  return { sync, importBase };
}

const offer = () =>
  ctx.prisma.product.findFirstOrThrow({ where: { locationId: salon.locationId } });
const adjust = (id: string, operation: 'write-off' | 'restock') =>
  ctx
    .http()
    .post(base + '/products/' + id + '/' + operation)
    .set(owner.auth)
    .send({ quantity: 1 })
    .expect(200);

it('zeros a product removed from Base after a write-off and records only the remaining pieces', async () => {
  const { importBase, sync } = await baseSync();
  await importBase().expect(200);
  const { id } = await offer();
  await adjust(id, 'write-off');
  expect(await sync(null)).toMatchObject({ changed: 1 });
  expect(await offer()).toMatchObject({ id, stockQuantity: 0, priceGrosze: 9000 });
  expect(
    await ctx.prisma.stockMovement.findMany({ where: { productId: id, quantityAfter: 0 } }),
  ).toMatchObject([{ kind: 'correction', change: -9, note: 'Base' }]);
});

describe.each(['Base', 'IMP1'] as const)('%s stock ownership', (source) => {
  // Base has not been told about the salon's own movements, so its count is corrected by them
  // (N66). A file is the count itself.
  const counted = (count: number, movements: number) =>
    source === 'Base' ? count + movements : count;

  async function start() {
    if (source === 'IMP1') {
      const reload = async (stock: number, price = 90) => {
        expect((await run([{ ...item, stock, priceGrosze: price * 100 }])).skipped).toEqual([]);
      };
      await reload(10);
      return reload;
    }
    const { sync, importBase } = await baseSync();
    await importBase().expect(200);
    return sync;
  }

  it('keeps following the source after a write-off even when the next count agrees', async () => {
    const reload = await start();
    const { id } = await offer();
    expect(await offer()).toMatchObject({ stockQuantity: 10 });
    await adjust(id, 'write-off');
    expect(await offer()).toMatchObject({ stockQuantity: 9 });
    await reload(9);
    expect(await offer()).toMatchObject({ id, stockQuantity: 9 });
    await reload(4);
    expect(await offer()).toMatchObject({ id, stockQuantity: 4 });
    expect(await ctx.prisma.stockMovement.count({ where: { productId: id } })).toBe(3);
  });

  it('updates legacy price and quantity without claiming the local name, channels or card', async () => {
    const card = await ctx.prisma.catalogProduct.create({
      data: {
        createdByLocationId: salon.locationId,
        name: item.name,
        ean: item.ean,
        description: 'Local description',
      },
    });
    const local = {
      name: 'Local clay',
      inSalonShop: false,
      inMarketplace: false,
      catalogProductId: card.id,
    };
    const { id } = await ctx.prisma.product.create({
      data: {
        ...local,
        locationId: salon.locationId,
        externalRef: source === 'Base' ? 'base:1:3' : 'catalog:' + item.key,
        priceGrosze: 9000,
        stockQuantity: 10,
        country: 'PL',
        currency: 'PLN',
      },
    });
    if (source === 'Base') {
      const { sync, importBase } = await baseSync();
      await sync(4, 80);
      expect(await offer()).toMatchObject({ ...local, id, stockQuantity: 4, priceGrosze: 8000 });
      await importBase().expect(200);
      expect(await offer()).toMatchObject({ ...local, id, stockQuantity: 10, priceGrosze: 9000 });
    } else {
      expect((await run([{ ...item, stock: 4, priceGrosze: 8000 }])).skipped).toEqual([]);
      expect(await offer()).toMatchObject({ ...local, id, stockQuantity: 4, priceGrosze: 8000 });
    }
    expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
      { id: card.id, description: 'Local description', name: item.name },
    ]);
  });

  it('does not pin unchanged form values or deliveries, and protects a real edit even after a movement back to the imported count', async () => {
    const reload = await start();
    const { id } = await offer();
    await adjust(id, 'restock');
    expect(await offer()).toMatchObject({ stockQuantity: 11 });
    const save = (stockQuantity: number) =>
      ctx
        .http()
        .patch(base + '/products/' + id)
        .set(owner.auth)
        .send({ name: 'Local clay', priceGrosze: 9000, stockQuantity })
        .expect(200);
    await save(11);
    await reload(8);
    expect(await offer()).toMatchObject({ name: 'Local clay', stockQuantity: counted(8, 1) });
    await save(7);
    await ctx
      .http()
      .post(base + '/products/delivery')
      .set(owner.auth)
      .send({ items: [{ productId: id, quantity: 1 }] })
      .expect(200);
    await reload(4, 80);
    expect(await offer()).toMatchObject({ id, stockQuantity: 8, priceGrosze: 8000 });
  });

  it('keeps a manual price while accepting new stock after a delivery', async () => {
    const reload = await start();
    const { id } = await offer();
    await ctx
      .http()
      .patch(base + '/products/' + id)
      .set(owner.auth)
      .send({ priceGrosze: 7500 })
      .expect(200);
    await ctx
      .http()
      .post(base + '/products/delivery')
      .set(owner.auth)
      .send({ items: [{ productId: id, quantity: 3 }] })
      .expect(200);
    expect(await offer()).toMatchObject({ stockQuantity: 13 });
    await reload(6, 75);
    await reload(4, 80);
    expect(await offer()).toMatchObject({ id, stockQuantity: counted(4, 3), priceGrosze: 7500 });
  });

  it('continues updating after a sale at a visit and after returning the pieces by removing the sale', async () => {
    const reload = await start();
    const { id: productId } = await offer();
    const { locationId } = salon;
    const staff = await ctx.prisma.staffMember.create({
      data: { locationId, displayName: 'Anna' },
    });
    const service = await ctx.prisma.service.create({
      data: { locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 5000 },
    });
    const endAt = new Date();
    const visit = await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId: staff.id,
        serviceId: service.id,
        status: 'completed',
        source: 'manual',
        startAt: new Date(endAt.getTime() - 1800000),
        endAt,
        blockedUntil: endAt,
        priceGrosze: 5000,
        durationMinutes: 30,
        bufferMinutes: 0,
      },
    });
    const url = base + '/appointments/' + visit.id + '/products';
    const { body } = await ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({ productId, quantity: 2 })
      .expect(201);
    expect(await offer()).toMatchObject({ stockQuantity: 8 });
    await reload(6);
    expect(await offer()).toMatchObject({ stockQuantity: counted(6, -2) });
    await ctx
      .http()
      .delete(url + '/' + body.sales[0].id)
      .set(owner.auth)
      .expect(200);
    expect(await offer()).toMatchObject({ stockQuantity: counted(8, -2) });
    await reload(4);
    expect(await offer()).toMatchObject({ stockQuantity: 4 });
  });

  it.each(['cancelled', 'delivered'])('keeps syncing after a %s Market order', async (status) => {
    const reload = await start();
    const { id: productId } = await offer();
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: {
        onlineBookingEnabled: true,
        shopFulfillment: ['shipping'],
        shippingPriceGrosze: 1500,
      },
    });
    const checkout = '/v1/public/locations/' + salon.slug + '/shop/orders';
    const email = 'buyer@example.org';
    await ctx
      .http()
      .post(checkout + '/code')
      .send({ email })
      .expect(202);
    const code = ctx.mail.lastTo(email)?.text.match(/\b\d{6}\b/)?.[0];
    const { body } = await ctx
      .http()
      .post(checkout)
      .send({
        email,
        code,
        name: 'Anna',
        phone: '+48600100200',
        street: 'Polna 2',
        city: 'Warszawa',
        postalCode: '00-001',
        country: 'PL',
        locale: 'pl',
        items: [{ productId, quantity: 2 }],
      })
      .expect(201);
    const change = (data: object) =>
      ctx
        .http()
        .post(base + '/shop/orders/' + body.id + '/status')
        .set(owner.auth)
        .send(data)
        .expect(200);
    await change({ status: 'accepted' });
    if (status === 'delivered')
      await change({ status: 'shipped', carrier: 'dpd', trackingNumber: 'PL123' });
    await change({ status });
    expect(await offer()).toMatchObject({ stockQuantity: status === 'delivered' ? 8 : 10 });
    expect(
      (
        await ctx
          .http()
          .get(base + '/products')
          .set(owner.auth)
          .expect(200)
      ).body.reserved,
    ).toEqual([]);
    await reload(4);
    expect(await offer()).toMatchObject({
      stockQuantity: counted(4, status === 'delivered' ? -2 : 0),
    });
  });
});

it.each(['Base', 'IMP1'])(
  'applies the reviewed name on the next %s import only for the same card',
  async (source) => {
    const admin = await signUp(ctx, 'admin@example.com');
    await openPanel(ctx, admin);
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Wax 50 ml', ean: item.ean },
    });
    const path = '/v1/admin/sellers/catalog-requests';
    const baseImport = source === 'Base' ? (await configureBase()).importBase : null;
    const submit = async () => (baseImport ? (await baseImport().expect(200)).body : run([item]));
    expect(await submit()).toMatchObject({ created: 0, updated: 0 });
    expect(await ctx.prisma.product.count()).toBe(0);
    const { body } = await ctx.http().get(path).set(admin.auth).expect(200);
    expect(body).toMatchObject([{ ean: item.ean, name: item.name, cardName: card.name }]);
    await ctx
      .http()
      .patch(path + '/' + body[0].id)
      .set(admin.auth)
      .send({ status: 'approved' })
      .expect(200);
    expect(await submit()).toMatchObject({ created: 1, skipped: [] });
    expect(await submit()).toMatchObject({ created: 0, updated: 1, skipped: [] });
    expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
      { id: card.id, name: card.name },
    ]);
    expect(await ctx.prisma.product.findMany()).toMatchObject([
      { catalogProductId: card.id, stockQuantity: 10 },
    ]);
    expect(await ctx.prisma.stockMovement.count()).toBe(1);
    expect(await queue()).toEqual([{ status: 'approved', reason: 'name', ean: item.ean }]);
  },
);

it('keeps two Base products with one code apart and renews a linked one with a mistyped code', async () => {
  const { api, path, product } = await configureBase();
  const twin = { ...product, id: '4', name: item.name, prices: { '2': 45 }, stock: { bl_1: 3 } };
  const both = [product, twin];
  vi.spyOn(api, 'listProducts').mockImplementation(async () => both);
  vi.spyOn(api, 'productsData').mockImplementation(async () => both);
  for (let n = 0; n < 2; n++)
    await ctx
      .http()
      .post(path + '/import')
      .set(owner.auth)
      .send({ items: both.map((p) => ({ externalId: p.id })) })
      .expect(200);
  const rows = () => ctx.prisma.product.findMany({ orderBy: { externalRef: 'asc' } });
  expect(await rows()).toMatchObject([
    { externalRef: 'base:1:3', barcode: item.ean },
    { externalRef: 'base:1:4', barcode: null, priceGrosze: 4500, stockQuantity: 3 },
  ]);
  product.ean = item.ean.slice(0, -1) + ((Number(item.ean.at(-1)) + 1) % 10);
  product.stock.bl_1 = 1;
  await ctx
    .http()
    .post(path + '/sync')
    .set(owner.auth)
    .expect(200);
  expect((await rows())[0]).toMatchObject({ barcode: item.ean, stockQuantity: 1 });
});

it('requires confirmation for checked Base corrections and resumes only stock on the next sync', async () => {
  const { importBase, sync } = await baseSync();
  await importBase().expect(200);
  const { id } = await offer();
  const patch = (data: object) =>
    ctx
      .http()
      .patch(base + '/products/' + id)
      .set(owner.auth)
      .send(data);
  const mode = async () =>
    (
      await ctx
        .http()
        .get(base + '/products')
        .set(owner.auth)
        .expect(200)
    ).body.products[0].baseStockMode;
  expect(await mode()).toBe('base');
  const edit = { stockQuantity: 8, expectedStockQuantity: 10, priceGrosze: 6500 };
  expect((await patch(edit).expect(409)).body.error.code).toBe('BASE_STOCK_CONFIRMATION_REQUIRED');
  expect(await offer()).toMatchObject({ stockQuantity: 10, priceGrosze: 9000 });
  await patch({ ...edit, baseStockMode: 'manual' }).expect(200);
  expect(await mode()).toBe('manual');
  await sync(6, 80);
  expect(await offer()).toMatchObject({ stockQuantity: 8, priceGrosze: 6500 });
  await patch({ baseStockMode: 'base', stockQuantity: 1 }).expect(400);
  await patch({ baseStockMode: 'base' }).expect(200);
  await patch({ baseStockMode: 'base' }).expect(200);
  expect(await mode()).toBe('base');
  expect(await offer()).toMatchObject({ stockQuantity: 8 });
  await sync(5, 70);
  expect(await offer()).toMatchObject({ stockQuantity: 5, priceGrosze: 6500 });
  expect(await ctx.prisma.stockMovement.count({ where: { productId: id } })).toBe(3);
});

it('does not reapply the same catalog count after a movement even if the price changed', async () => {
  await run([item]);
  const { id } = await offer();
  await adjust(id, 'write-off');
  expect((await run([{ ...item, priceGrosze: 6500 }])).skipped).toEqual([]);
  expect(await offer()).toMatchObject({ stockQuantity: 9, priceGrosze: 6500 });
  expect(await ctx.prisma.stockMovement.count({ where: { productId: id } })).toBe(2);
});
