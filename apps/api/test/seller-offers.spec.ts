import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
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

type Salon = Awaited<ReturnType<typeof createOrgWithLocation>>;
let ctx: TestContext;
let owner: SignedInUser;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'offers@example.org');
  salon = await createOrgWithLocation(ctx, owner, 'First');
});

const base = ({ orgId, locationId }: Salon) => `/v1/organizations/${orgId}/locations/${locationId}`;
const seller = ({ orgId, locationId }: Salon) =>
  ctx.prisma.seller.create({
    data: { organizationId: orgId, name: 'Shop', locations: { create: [{ locationId }] } },
  });
const offer = (legacyProductId: string) =>
  ctx.prisma.sellerOffer.findUniqueOrThrow({
    where: { legacyProductId },
    include: { product: true, variant: true },
  });
const review = () =>
  ctx.prisma.$queryRaw`SELECT product_id, issues FROM seller_offer_review ORDER BY product_id`;
const replay = () => ctx.prisma.$executeRaw`SELECT link_seller_offers(NULL, NULL)`;

it('publishes the original PF1 IDs and reads price, cost, stock and flags only from each Product', async () => {
  const { locationId } = salon;
  const { id: sellerId } = await verifiedSeller(ctx, locationId, owner.userId);
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { marketVerified: true, onlineBookingEnabled: true, ...LEGAL_TEXTS },
  });
  const form = {
    name: 'Clay',
    inSalonShop: true,
    inMarketplace: true,
    compareAtPriceGrosze: 2500,
    variants: [
      {
        label: '50 ml',
        sku: 'A',
        ean: '0859104005020',
        priceGrosze: 990,
        purchasePriceGrosze: 800,
        stockQuantity: 0,
      },
      { label: '100 ml', sku: 'B', ean: '5060970031959', priceGrosze: 1800, stockQuantity: 3 },
    ],
  };
  const save = (data: object) =>
    ctx
      .http()
      .post(base(salon) + '/shop/catalog/form')
      .set(owner.auth)
      .send({ ...form, ...data })
      .expect(201);
  const draftId = (await save({ status: 'draft' })).body.ids[0];
  expect(await ctx.prisma.sellerOffer.count()).toBe(0);
  const [small, large] = (await save({ draftId, status: 'active' })).body.ids;
  expect(small).toBe(draftId);
  const a = await offer(small);
  const b = await offer(large);
  expect(a.variantId).not.toBe(b.variantId);
  for (const [i, row] of [a, b].entries()) {
    const { ean, label, ...commercial } = form.variants[i]!;
    expect(row).toMatchObject({
      sellerId,
      locationId,
      variant: { catalogProductId: a.product.catalogProductId, variantKey: 'ean:' + ean },
      product: {
        ...commercial,
        id: row.legacyProductId,
        catalogProductId: a.product.catalogProductId,
        country: 'PL',
        currency: 'PLN',
        barcode: ean,
        variantLabel: label,
        compareAtPriceGrosze: 2500,
        active: true,
        inSalonShop: true,
        inMarketplace: true,
      },
    });
  }

  const patch = {
    priceGrosze: 950,
    purchasePriceGrosze: 720,
    stockQuantity: null,
    inMarketplace: false,
  };
  await ctx
    .http()
    .patch(base(salon) + '/products/' + small)
    .set(owner.auth)
    .send(patch)
    .expect(200);
  expect(await offer(small)).toMatchObject({ variantId: a.variantId, product: patch });
  expect(await offer(large)).toEqual(b);
  const list = await ctx
    .http()
    .get('/v1/public/locations/' + salon.slug + '/products')
    .expect(200);
  expect(list.body.products).toContainEqual(
    expect.objectContaining({ id: small, priceGrosze: 950 }),
  );
  expect(JSON.stringify(list.body)).not.toMatch(/purchasePrice|stockQuantity|supplier/);
  const market = await ctx.http().get('/v1/public/shop/products').expect(200);
  expect(market.body.products[0].offers).toMatchObject([{ productId: large, priceGrosze: 1800 }]);
  expect(await review()).toEqual([]);
});

it('backfills singleton cards once, including inactive products, without importing stock or changing legacy data', async () => {
  const { locationId } = salon;
  const { id: sellerId } = await seller(salon);
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Oil', ean: '0123456789012' },
  });
  const data = { locationId, country: 'PL', currency: 'PLN', priceGrosze: 0, name: 'Oil' };
  const local = await ctx.prisma.product.create({ data });
  const previous = await ctx.prisma.product.create({
    data: {
      ...data,
      catalogProductId: card.id,
      barcode: card.ean,
      externalRef: 'base:1:19',
      priceGrosze: 1050,
      purchasePriceGrosze: 600,
      stockQuantity: null,
      active: false,
      inSalonShop: true,
    },
  });
  // Recreate the state immediately before M2 with only the old rows present.
  await ctx.prisma.sellerOffer.deleteMany({ where: { locationId } });
  await ctx.prisma.productVariant.deleteMany({ where: { catalogProductId: card.id } });
  expect(await review()).toEqual([{ product_id: previous.id, issues: ['missing_offer'] }]);
  await replay();
  const first = await offer(previous.id);
  expect(first).toMatchObject({
    sellerId,
    variant: { catalogProductId: card.id, variantKey: 'default' },
  });
  expect(first.product).toEqual(previous);
  await replay();
  expect(await offer(previous.id)).toEqual(first);
  expect(await ctx.prisma.product.findUnique({ where: { id: local.id } })).toEqual(local);
  expect(await ctx.prisma.sellerOffer.count()).toBe(1);
  expect(await ctx.prisma.productVariant.count()).toBe(1);
  expect(await ctx.prisma.stockMovement.count()).toBe(0);
  expect(
    await ctx.prisma.$queryRaw`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name IN ('seller_offer','product_variant')
    AND column_name IN ('price_grosze','compare_at_price_grosze','purchase_price_grosze',
      'stock_quantity','active','in_salon_shop','in_marketplace','country','currency')
  `,
  ).toEqual([]);
});

it('shares only confirmed sizes across shops and refuses another location’s seller', async () => {
  const other = await createOrgWithLocation(ctx, owner, 'Second');
  const first = await seller(salon);
  const second = await seller(other);
  const code = '0859104005020';
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Oil', variantCodes: [code] },
  });
  const add = (locationId: string, barcode: string | null, priceGrosze: number) =>
    ctx.prisma.product.create({
      data: {
        locationId,
        catalogProductId: card.id,
        name: 'Oil',
        country: 'PL',
        currency: 'PLN',
        barcode,
        variantLabel: '30 ml',
        priceGrosze,
      },
    });
  const a = await offer((await add(salon.locationId, code, 1200)).id);
  const b = await offer((await add(other.locationId, code, 800)).id);
  expect(a.sellerId).toBe(first.id);
  expect(b).toMatchObject({
    sellerId: second.id,
    variantId: a.variantId,
    product: { priceGrosze: 800 },
  });
  await expect(
    ctx.prisma.sellerOffer.update({
      where: { legacyProductId: a.legacyProductId },
      data: { sellerId: second.id },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
  const x = await add(salon.locationId, null, 800);
  const y = await add(other.locationId, null, 800);
  expect((await offer(x.id)).variantId).not.toBe((await offer(y.id)).variantId);
  expect(await review()).toEqual(
    expect.arrayContaining([
      { product_id: x.id, issues: ['unconfirmed_variant'] },
      { product_id: y.id, issues: ['unconfirmed_variant'] },
    ]),
  );
});

it('reports unresolved sellers, markets and channels without guessing or transferring an existing offer', async () => {
  const { locationId } = salon;
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Oil' } });
  const data = {
    locationId,
    name: 'Oil',
    catalogProductId: card.id,
    priceGrosze: 500,
    inMarketplace: true,
  };
  const first = await ctx.prisma.product.create({ data });
  const issues = ['unresolved_seller', 'market_mismatch', 'invalid_channels'];
  expect(await review()).toEqual([{ product_id: first.id, issues }]);
  const shop = await seller(salon);
  expect((await offer(first.id)).sellerId).toBe(shop.id);
  await seller(salon);
  const second = await ctx.prisma.product.create({ data });
  await replay();
  expect(await ctx.prisma.sellerOffer.count()).toBe(1);
  expect(await offer(first.id)).toMatchObject({ sellerId: shop.id, product: first });
  expect(await review()).toContainEqual({ product_id: second.id, issues });
});

it('reconciles card codes and relinking without changing the sale ID or leaving a stale variant', async () => {
  const { id: sellerId } = await seller(salon);
  const code = '0859104005020';
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Oil', ean: '5060970031959' },
  });
  const { body: product } = await ctx
    .http()
    .post(base(salon) + '/products')
    .set(owner.auth)
    .send({ name: 'Oil', catalogProductId: card.id, barcode: code, priceGrosze: 420 })
    .expect(201);
  expect(await review()).toEqual([{ product_id: product.id, issues: ['unconfirmed_variant'] }]);
  await ctx.prisma.catalogProduct.update({
    where: { id: card.id },
    data: { variantCodes: [code] },
  });
  const confirmed = await offer(product.id);
  expect(confirmed.variant).toMatchObject({ catalogProductId: card.id, variantKey: 'ean:' + code });
  expect(await review()).toEqual([]);
  const link = (catalogProductId: string | null) =>
    ctx
      .http()
      .patch(base(salon) + '/products/' + product.id)
      .set(owner.auth)
      .send({ catalogProductId })
      .expect(200);
  await link(null);
  expect(await offer(product.id)).toMatchObject({
    sellerId,
    variant: null,
    product: { catalogProductId: null },
  });
  await link(card.id);
  expect(await offer(product.id)).toMatchObject({
    sellerId,
    variantId: confirmed.variantId,
    product: { id: product.id, priceGrosze: 420 },
  });
});
