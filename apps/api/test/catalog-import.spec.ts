import { verifiedSeller } from './seller-fixture';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AuditService } from '../src/common/audit.service';
import { importCatalog } from '../src/shop/catalog-import';
import { catalogDescription } from '../src/shop/catalog-media';
import * as photos from '../src/shop/integrations/product-photos';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const item = {
  key: 'LGR0003',
  name: 'Clay · 50 ml',
  brand: 'London Grooming',
  category: 'styling',
  barcode: '6398539128734',
  ean: null,
  priceGrosze: 9000,
  stock: 13,
  offer: true,
  inSalonShop: true,
  inMarketplace: false,
  sourceHandle: 'clay',
  image: null,
};
let ctx: TestContext;
let owner: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let base: string;
const run = (items: unknown[], dryRun = false, as = owner.email) =>
  importCatalog(ctx.app, { items }, { location: salon.slug, as, dryRun });

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  salon = await createOrgWithLocation(ctx, owner, 'Gestalt');
  base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: { onlineBookingEnabled: true, ...LEGAL_TEXTS },
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ product: { body_html: '<p>OPIS: Glinka &amp; wosk.</p><p>🎁 Gratis!</p>' } }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('imports as the owner, keeps shop codes private and supports ordinary price and stock edits', async () => {
  expect(await run([item])).toEqual({ created: 1, updated: 0, skipped: [], warnings: [] });
  expect(fetch).toHaveBeenCalledWith(
    'https://hairgestalt.pl/products/clay.json',
    expect.anything(),
  );
  const card = await ctx.prisma.catalogProduct.findFirstOrThrow();
  expect(card).toMatchObject({
    createdByLocationId: salon.locationId,
    name: item.name,
    brand: item.brand,
    category: 'styling',
    ean: null,
    description: 'Glinka & wosk.',
  });
  const product = await ctx.prisma.product.findFirstOrThrow();
  expect(product).toMatchObject({
    locationId: salon.locationId,
    catalogProductId: card.id,
    barcode: item.barcode,
    priceGrosze: 9000,
    stockQuantity: 13,
    inMarketplace: false,
  });
  expect(await ctx.prisma.auditLog.findFirst({ where: { entityId: product.id } })).toMatchObject({
    organizationId: salon.orgId,
    actorUserId: owner.userId,
  });
  expect(await ctx.prisma.stockMovement.findFirst()).toMatchObject({
    createdByUserId: owner.userId,
    kind: 'stocktake',
    quantityAfter: 13,
  });
  const market = await ctx.http().get('/v1/public/shop/products').expect(200);
  expect(market.body.products).toEqual([]);
  const shop = await ctx.http().get(`/v1/public/locations/${salon.slug}/products`).expect(200);
  expect(shop.body.products).toMatchObject([{ id: product.id }]);
  const edited = await ctx
    .http()
    .patch(`${base}/products/${product.id}`)
    .set(owner.auth)
    .send({ priceGrosze: 8500, stockQuantity: 10 })
    .expect(200);
  expect(edited.body).toMatchObject({ stockQuantity: 10, priceGrosze: 8500 });
  const history = await ctx
    .http()
    .get(`${base}/products/${product.id}/stock-history`)
    .set(owner.auth)
    .expect(200);
  expect(history.body.movements).toMatchObject([
    { kind: 'correction', change: -3, quantityAfter: 10, byName: 'Test Owner' },
    { kind: 'stocktake', change: 13, quantityAfter: 13, byName: 'Test Owner' },
  ]);
});

it('matches a manually added barcode, previews changes and preserves the offer on a card-only run', async () => {
  const { body } = await ctx
    .http()
    .post(`${base}/products`)
    .set(owner.auth)
    .send({ name: 'Old name', barcode: item.barcode, priceGrosze: 1000, stockQuantity: 2 })
    .expect(201);
  expect(await run([item], true)).toMatchObject({ updated: 1, skipped: [] });
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    { id: body.id, priceGrosze: 1000, stockQuantity: 2 },
  ]);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  expect(await run([item])).toMatchObject({ updated: 1, skipped: [] });
  expect(await run([{ ...item, offer: false, stock: 0, priceGrosze: 0 }])).toMatchObject({
    updated: 1,
    skipped: [],
  });
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    {
      id: body.id,
      name: item.name,
      externalRef: 'catalog:' + item.key,
      priceGrosze: item.priceGrosze,
      stockQuantity: item.stock,
    },
  ]);
  expect(await ctx.prisma.stockMovement.count({ where: { kind: 'stocktake' } })).toBe(1);
});

it('updates by EAN and key without a barcode, changing stock, channels and photo in place', async () => {
  const bytes = await sharp({
    create: { width: 40, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
  vi.spyOn(photos, 'fetchProductImage').mockResolvedValue({ bytes, type: 'image/png' });
  const row = {
    ...item,
    ean: '0720171984953',
    barcode: null,
    image: 'https://cdn.shopify.com/photo.png',
  };
  expect((await run([row])).skipped).toEqual([]);
  const first = await ctx.prisma.photo.findFirstOrThrow();
  const { data, info } = await sharp(first.data).raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 1200, height: 1200, channels: 3 });
  const pixel = (x: number, y: number) => data[(y * 1200 + x) * 3];
  expect(pixel(290, 600)).toBe(255);
  expect(pixel(310, 600)).toBeCloseTo(127, -1);
  expect(pixel(600, 0)).toBeCloseTo(127, -1);
  await verifiedSeller(ctx, salon.locationId, owner.userId);
  const updated = { ...row, name: 'Clay 50 ml', priceGrosze: 9500, stock: 4, inMarketplace: true };
  expect(await run([updated])).toMatchObject({ created: 0, updated: 1, skipped: [] });
  expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
    { id: first.catalogProductId, ean: row.ean, name: updated.name },
  ]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    { stockQuantity: 4, priceGrosze: 9500, inMarketplace: true, barcode: null },
  ]);
  expect(await ctx.prisma.photo.findMany()).toMatchObject([
    { id: expect.not.stringMatching(first.id), catalogProductId: first.catalogProductId },
  ]);
  const market = await ctx.http().get('/v1/public/shop/products').expect(200);
  expect(market.body.products).toMatchObject([{ id: first.catalogProductId }]);
  expect((await run([updated])).skipped).toEqual([]);
  expect(await ctx.prisma.stockMovement.count()).toBe(2);
});

it('creates and updates just the card by brand and name when offer is false, tolerating a site outage', async () => {
  const row = { ...item, stock: 0, offer: false, inSalonShop: false };
  vi.mocked(fetch).mockRejectedValue(new Error('offline'));
  expect(await run([row])).toMatchObject({ created: 1, skipped: [] });
  expect(await run([{ ...row, category: 'hair_care' }])).toMatchObject({ updated: 1, skipped: [] });
  expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
    {
      name: item.name,
      createdByLocationId: salon.locationId,
      description: null,
      category: 'hair_care',
      ean: null,
    },
  ]);
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await ctx.prisma.photo.count()).toBe(0);
  expect(await ctx.prisma.stockMovement.count()).toBe(0);
});

it('refuses a manager and rolls the entire item back if the audit fails, then continues', async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  await ctx.prisma.membership.create({
    data: { organizationId: salon.orgId, userId: manager.userId, role: 'manager' },
  });
  await expect(run([item], false, manager.email)).rejects.toThrow(/владельцем/);
  expect(fetch).not.toHaveBeenCalled();
  vi.spyOn(ctx.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('audit failed'));
  const next = { ...item, key: 'second', barcode: null, name: 'Clay 100 ml' };
  const result = await run([item, next]);
  expect(result).toMatchObject({ created: 1, skipped: ['LGR0003 — audit failed'] });
  expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([{ name: next.name }]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([{ name: next.name }]);
  expect(await ctx.prisma.stockMovement.count()).toBe(1);
});

it('previews all three files without network calls, cards, offers, photos, movements or audit entries', async () => {
  const before = await ctx.prisma.auditLog.count();
  for (const [brand, count] of [
    ['london-grooming', 42],
    ['solomons', 36],
    ['mezzalama', 34],
  ] as const) {
    const file = JSON.parse(
      readFileSync(
        resolve(__dirname, '../../../data/catalog/2026-12-16-' + brand + '.json'),
        'utf8',
      ),
    );
    expect(await run(file.items, true)).toEqual({
      created: count,
      updated: 0,
      skipped: [],
      warnings: [],
    });
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await ctx.prisma.stockMovement.count()).toBe(0);
  expect(await ctx.prisma.photo.count()).toBe(0);
  expect(await ctx.prisma.auditLog.count()).toBe(before);
});

it('strips promotional lines and cuts at a sentence boundary', () => {
  const text = 'Glinka do włosów. '.repeat(32).trim();
  expect(
    catalogDescription(`<p><b>OPIS:</b> ${text}</p>
  💡 Gratis<br>🎁 Gratis<br>Produkt z darmową dostawą<br>Wybierz 100 ml<br>Rozmiar +30 zł<br>Dodaj ją do koszyka<br>
  ${'Jeszcze więcej słów '.repeat(8)}.`),
  ).toBe(text);
  expect(catalogDescription('OPIS: To&nbsp;działa!<br>Wybierz 100 ml<br>Dodaj ją do koszyka')).toBe(
    'To działa!',
  );
});

it('regroups an earlier import by sourceHandle without replacing its stock IDs', async () => {
  const large = {
    ...item,
    name: 'Clay · 100 ml',
    key: 'large',
    barcode: '0720171984953',
    ean: '0720171984953',
    priceGrosze: 12000,
  };
  await run([item]);
  await run([large]);
  const ids = (await ctx.prisma.product.findMany()).map((row) => row.id).sort();
  for (const input of [
    [item, large],
    [large, item],
  ]) {
    expect((await run(input)).skipped).toEqual([]);
    const rows = await ctx.prisma.product.findMany({ orderBy: { priceGrosze: 'asc' } });
    expect(rows.map((row) => row.id).sort()).toEqual(ids);
    expect(rows.map((row) => row.variantLabel)).toEqual(['50 ml', '100 ml']);
    expect(rows[0]!.catalogProductId).toBe(rows[1]!.catalogProductId);
  }
});

it('uses the handle even if a capacity has no separator and neither row has an EAN', async () => {
  const small = { ...item, name: 'Clay 50 ml' };
  const large = { ...item, name: 'Clay 100 ml', key: 'other', barcode: null };
  for (const input of [
    [small, large],
    [large, small],
  ]) {
    expect((await run(input)).skipped).toEqual([]);
    expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([{ name: 'Clay' }]);
    expect(await ctx.prisma.product.findMany({ orderBy: { name: 'asc' } })).toMatchObject([
      { variantLabel: '100 ml' },
      { variantLabel: '50 ml' },
    ]);
  }
});

it.each(['0720171984953', '0-720 171984953'])(
  'keeps one offer when a new source key spells a UPC as %s',
  async (code) => {
    const upc = '720171984953';
    const row = { ...item, barcode: upc, ean: upc };
    expect((await run([row])).created).toBe(1);
    const original = await ctx.prisma.product.findFirstOrThrow();
    const alias = { ...row, key: 'other', barcode: code, ean: code };
    expect((await run([alias])).created).toBe(0);
    expect(await ctx.prisma.product.findMany()).toEqual([original]);
    expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  },
);

it('keeps updating both products of a salon that already has the two spellings of a code', async () => {
  const upc = { ...item, name: 'Clay', barcode: '720171984953' };
  const ean = { ...item, name: 'Wax', key: 'other', barcode: '0720171984953' };
  // The duplicate was stored before spellings of one code were compared.
  await run([upc, { ...ean, barcode: null }]);
  await ctx.prisma.product.update({
    where: { id: (await ctx.prisma.product.findFirstOrThrow({ where: { name: 'Wax' } })).id },
    data: { barcode: ean.barcode },
  });
  const ids = (await ctx.prisma.product.findMany({ orderBy: { name: 'asc' } })).map((p) => p.id);
  expect(
    await run([
      { ...upc, priceGrosze: 9100, stock: 5 },
      { ...ean, priceGrosze: 9200, stock: 6 },
    ]),
  ).toMatchObject({ created: 0, updated: 2, skipped: [] });
  expect(await ctx.prisma.product.findMany({ orderBy: { name: 'asc' } })).toMatchObject([
    { id: ids[0], barcode: upc.barcode, priceGrosze: 9100, stockQuantity: 5 },
    { id: ids[1], barcode: ean.barcode, priceGrosze: 9200, stockQuantity: 6 },
  ]);
  // A third key with either spelling still cannot take one of them over.
  const third = await run([{ ...upc, key: 'third', name: 'Paste', stock: 1 }]);
  expect(third.created).toBe(0);
  expect(third.skipped).toHaveLength(1);
});

it('shares a card between concurrent salon imports and refuses a foreign owner', async () => {
  const second = await signUp(ctx, 'second@example.com');
  const other = await createOrgWithLocation(ctx, second, 'Other');
  const row = { ...item, ean: '96385074' };
  const load = (as: string) =>
    importCatalog(ctx.app, { items: [row] }, { location: other.slug, as, dryRun: false });
  await expect(load(owner.email)).rejects.toThrow('владельцем');
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await ctx.prisma.catalogProduct.count()).toBe(0);
  const results = await Promise.all([run([row]), load(second.email)]);
  for (const result of results) expect(result).toMatchObject({ created: 1, skipped: [] });
  const cards = await ctx.prisma.catalogProduct.findMany();
  expect(cards).toHaveLength(1);
  expect(await ctx.prisma.product.count({ where: { catalogProductId: cards[0]!.id } })).toBe(2);
});

it('keeps the photo on an identical reimport', async () => {
  const bytes = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'blue' } })
    .png()
    .toBuffer();
  vi.spyOn(photos, 'fetchProductImage').mockResolvedValue({ bytes, type: 'image/png' });
  const row = { ...item, image: 'https://cdn.shopify.com/photo.png' };
  expect((await run([row])).created).toBe(1);
  const first = await ctx.prisma.photo.findFirstOrThrow();
  const product = await ctx.prisma.product.findFirstOrThrow();
  const card = await ctx.prisma.catalogProduct.findFirstOrThrow();
  expect((await run([row])).skipped).toEqual([]);
  expect(await ctx.prisma.product.findFirstOrThrow()).toEqual(product);
  expect(await ctx.prisma.catalogProduct.findFirstOrThrow()).toEqual(card);
  expect((await ctx.prisma.photo.findFirstOrThrow()).id).toBe(first.id);

  const manual = await ctx
    .http()
    .put(base + '/shop/catalog/' + card.id + '/photo')
    .set(owner.auth)
    .set('Content-Type', 'image/png')
    .send(bytes)
    .expect(200);
  await ctx
    .http()
    .patch(base + '/shop/catalog/' + card.id)
    .set(owner.auth)
    .send({ name: 'Salon clay' })
    .expect(200);
  expect((await run([row])).skipped).toEqual([]);
  expect(await ctx.prisma.catalogProduct.findMany()).toMatchObject([
    { id: card.id, name: 'Salon clay' },
  ]);
  expect((await ctx.prisma.photo.findFirstOrThrow()).id).toBe(manual.body.id);
});
