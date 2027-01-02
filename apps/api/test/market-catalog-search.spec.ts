import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { publicShopListSchema } from '../src/shop/shop.schemas';
import { createTestApp, resetState, signUp, type TestContext } from './helpers';
import { openSalon, type Salon } from './market-fixture';

let ctx: TestContext;
let salon: Salon;
const path = '/v1/public/shop/products';

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => ctx.app.close());
beforeEach(async () => {
  await resetState(ctx);
  salon = await openSalon(ctx, await signUp(ctx, 'first@example.org'), 'Studio Zorza');
});

async function list(query: object) {
  const { body } = await ctx.http().get(path).query(query).expect(200);
  return publicShopListSchema.parse(body);
}

function offer(
  catalogProductId: string,
  priceGrosze: number,
  variantLabel: string,
  source = salon,
) {
  return ctx.prisma.product.create({
    data: {
      locationId: source.locationId,
      name: 'Test',
      priceGrosze,
      variantLabel,
      catalogProductId,
      country: 'PL',
      currency: 'PLN',
      inSalonShop: true,
      inMarketplace: true,
      stockQuantity: 1,
    },
  });
}

it('matches reordered words, Polish letters, one edit and literal variant text on the same offer', async () => {
  const card = await ctx.prisma.catalogProduct.create({
    data: {
      name: 'Łagodna pianka',
      brand: 'Świt',
      ean: '12345678',
      variantCodes: ['1234567890123'],
    },
  });
  await offer(card.id, 900, 'Wanilia');
  const rose = await offer(card.id, 1200, 'Róża 50 ml');
  for (const q of [
    'roza swit lagodna',
    'PIANKA 50 ŚWIT',
    'łagonda róża',
    'roza pianak',
    'pianka rózA',
  ]) {
    expect(await list({ q })).toMatchObject({
      total: 1,
      products: [
        {
          id: card.id,
          sellerCount: 1,
          fromPriceGrosze: 1200,
          offers: [{ productId: rose.id }],
        },
      ],
    });
  }
  for (const q of ['1234-5678', '1234567 890123']) expect((await list({ q })).total).toBe(1);
  for (const q of ['12345679', 'wanilia roza', '100 ml', '%', '_'])
    expect((await list({ q })).total).toBe(0);
});

it('counts cards beyond the first 24, seeks through tied prices, and rejects reused filters', async () => {
  const ids = [];
  for (let i = 0; i < 26; i++) {
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: i === 25 ? 'Zimowy' : 'Letni', brand: 'Fala', category: 'tools' },
    });
    await offer(card.id, i === 25 ? 100 : 200, 'Standard');
    ids.push(card.id);
  }
  const filters = { sort: 'priceAsc', brand: 'Fala', category: 'tools', available: 'true' };
  const first = await list(filters);
  expect(first.products[0]?.id).toBe(ids[25]);
  expect(first).toMatchObject({
    total: 26,
    facets: {
      categories: [{ category: 'tools', count: 26 }],
      brands: [{ brand: 'Fala', count: 26 }],
      salons: [{ slug: salon.slug, count: 26 }],
      available: 26,
      minPriceGrosze: 100,
      maxPriceGrosze: 200,
    },
  });
  const cursor = first.nextCursor!;
  const second = await list({ ...filters, cursor });
  expect(second).toMatchObject({ total: 26, page: 2, nextCursor: null });
  expect([...first.products, ...second.products].map((p) => p.id)).toEqual([
    ids[25],
    ...ids.slice(0, 25).sort(),
  ]);
  await ctx
    .http()
    .get(path)
    .query({ ...filters, cursor, sort: 'priceDesc' })
    .expect(400);
  expect((await list({ ...filters, sort: 'priceDesc' })).products[0]?.fromPriceGrosze).toBe(200);
});

it('ranks available offers first, counts sellers once and excludes hidden sellers from every facet', async () => {
  const other = await openSalon(ctx, await signUp(ctx, 'second@example.org'), 'Studio Rosa');
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Pianka' } });
  const held = await offer(card.id, 100, 'Mini');
  await offer(card.id, 400, 'Maxi');
  const best = await offer(card.id, 300, 'Mini', other);
  await ctx.prisma.shopOrder.create({
    data: {
      locationId: salon.locationId,
      tokenHash: 'test-catalog',
      name: 'Test',
      email: 'order@example.org',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 0,
      totalGrosze: 100,
      items: { create: { productId: held.id, name: 'Test', quantity: 1, unitPriceGrosze: 100 } },
    },
  });
  expect(await list({ cursor: 'start' })).toMatchObject({
    products: [
      {
        sellerCount: 2,
        offerCount: 3,
        fromPriceGrosze: 300,
        offers: [{ productId: best.id, available: true }],
      },
    ],
  });
  expect((await list({ maxPriceGrosze: 300, salon: salon.slug, available: 'true' })).total).toBe(0);
  expect((await list({ minPriceGrosze: 300, maxPriceGrosze: 300 })).products[0]?.sellerCount).toBe(
    1,
  );
  await ctx.prisma.location.update({ where: { id: other.locationId }, data: { shopPaused: true } });
  expect((await list({ available: 'true' })).products[0]?.fromPriceGrosze).toBe(400);
  await ctx.prisma.seller.update({ where: { id: other.sellerId }, data: { status: 'blocked' } });
  expect(await list({ cursor: 'start' })).toMatchObject({
    products: [{ sellerCount: 1, offerCount: 2, fromPriceGrosze: 400 }],
    facets: { salons: [{ slug: salon.slug, count: 1 }] },
  });
  expect((await list({ salon: other.slug })).total).toBe(0);
});
