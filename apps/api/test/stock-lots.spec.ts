import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { reconcileLot } from '../src/shop/stock-lots';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let locationId: string;
let sellerId: string;
let products: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'stock@example.org');
  const salon = await createOrgWithLocation(ctx, owner, 'Salon');
  locationId = salon.locationId;
  products = `/v1/organizations/${salon.orgId}/locations/${locationId}/products`;
  sellerId = (
    await ctx.prisma.seller.create({
      data: { organizationId: salon.orgId, name: 'Shop', locations: { create: { locationId } } },
    })
  ).id;
});

async function create(stockQuantity: number | null) {
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Oil' } });
  const result = await ctx
    .http()
    .post(products)
    .set(owner.auth)
    .send({ name: 'Oil', catalogProductId: card.id, priceGrosze: 2500, stockQuantity })
    .expect(201);
  return result.body.id as string;
}

const replay = () => ctx.prisma.$executeRaw`SELECT backfill_stock()`;
const review = (id: string) => ctx.prisma.$queryRaw`
  SELECT physical, pending_review, identified, status FROM stock_review
  WHERE product_id = ${id}::uuid AND seller_id = ${sellerId}::uuid`;
const history = (productId: string) =>
  ctx.prisma.lotMovement.findMany({
    where: { productId },
    orderBy: { id: 'asc' },
    select: { quantityBefore: true, quantityAfter: true, lotId: true, warehouseId: true },
  });
const scope = (productId: string) => ({ productId, warehouseId: locationId, sellerId });
async function lot(productId: string, code: string) {
  const offer = await ctx.prisma.sellerOffer.findUniqueOrThrow({
    where: { legacyProductId: productId },
  });
  return ctx.prisma.lot.create({
    data: { variantId: offer.variantId!, manufacturer: 'Lab', code },
  });
}

it('opens existing stock once from the physical count without replaying prior movements', async () => {
  const id = await create(7);
  await ctx
    .http()
    .post(`${products}/${id}/write-off`)
    .set(owner.auth)
    .send({ quantity: 2 })
    .expect(200);
  const old = await ctx.prisma.stockMovement.findMany({
    where: { productId: id },
    orderBy: { createdAt: 'asc' },
  });
  expect(old.map((row) => row.change)).toEqual([7, -2]);
  // Restore pre-M3 state and run the actual transfer twice inside one transaction.
  await ctx.prisma.$transaction(async (tx) => {
    await tx.stockBalance.deleteMany({ where: { productId: id } });
    await tx.lotMovement.deleteMany({ where: { productId: id } });
    await tx.warehouse.delete({ where: { locationId } });
    await tx.$executeRaw`SELECT backfill_stock()`;
    await tx.$executeRaw`SELECT backfill_stock()`;
  });
  expect(await review(id)).toEqual([
    { physical: 5, pending_review: 5, identified: 0, status: 'pending_review' },
  ]);
  expect(await history(id)).toEqual([
    { warehouseId: locationId, lotId: null, quantityBefore: null, quantityAfter: 5 },
  ]);
  expect(
    await ctx.prisma.stockMovement.findMany({
      where: { productId: id },
      orderBy: { createdAt: 'asc' },
    }),
  ).toEqual(old);
  expect(await ctx.prisma.stockBalance.count({ where: { productId: id } })).toBe(1);
});

it('keeps an untracked product distinct from a counted zero, also after switching tracking off', async () => {
  const id = await create(null);
  const zero = await create(0);
  await replay();
  const untracked = [
    { physical: null, pending_review: null, identified: null, status: 'untracked' },
  ];
  expect(await review(id)).toEqual(untracked);
  expect(await history(id)).toEqual([]);
  expect(await review(zero)).toEqual([
    { physical: 0, pending_review: 0, identified: 0, status: 'counted' },
  ]);
  expect(await history(zero)).toMatchObject([{ quantityBefore: null, quantityAfter: 0 }]);
  const batch = await lot(id, 'L1');
  await expect(reconcileLot(ctx.prisma, scope(id), batch.id, 1)).rejects.toMatchObject({
    code: 'NOT_COUNTED',
  });
  await ctx
    .http()
    .post(`${products}/${id}/restock`)
    .set(owner.auth)
    .send({ quantity: 3 })
    .expect(200);
  await reconcileLot(ctx.prisma, scope(id), batch.id, 3);
  await ctx
    .http()
    .patch(`${products}/${id}`)
    .set(owner.auth)
    .send({ stockQuantity: null })
    .expect(200);
  await replay();
  expect(await review(id)).toEqual(untracked);
  expect(await ctx.prisma.stockBalance.count({ where: { productId: id } })).toBe(0);
  expect(await history(id)).toContainEqual({
    warehouseId: locationId,
    lotId: batch.id,
    quantityBefore: 3,
    quantityAfter: null,
  });
});

it('keeps verified LOTs on retry and receipt, but never guesses the LOT of a write-off', async () => {
  const id = await create(6);
  const batch = await lot(id, 'A');
  await reconcileLot(ctx.prisma, scope(id), batch.id, 4);
  const first = await history(id);
  expect(first).toMatchObject([
    { lotId: null, quantityBefore: null, quantityAfter: 6 },
    { lotId: null, quantityBefore: 6, quantityAfter: 2 },
    { lotId: batch.id, quantityBefore: null, quantityAfter: 4 },
  ]);
  await reconcileLot(ctx.prisma, scope(id), batch.id, 4);
  await replay();
  expect(await history(id)).toEqual(first);
  await ctx
    .http()
    .post(`${products}/${id}/restock`)
    .set(owner.auth)
    .send({ quantity: 2 })
    .expect(200);
  await replay();
  expect(await review(id)).toEqual([
    { physical: 8, pending_review: 4, identified: 4, status: 'pending_review' },
  ]);
  await ctx
    .http()
    .post(`${products}/${id}/write-off`)
    .set(owner.auth)
    .send({ quantity: 1 })
    .expect(200);
  expect(await review(id)).toEqual([
    { physical: 7, pending_review: 7, identified: 0, status: 'pending_review' },
  ]);
});

it('rejects another seller, location or variant and prevents double assignment under contention', async () => {
  const id = await create(5);
  const a = await lot(id, 'A');
  const b = await lot(id, 'B');
  const other = await lot(await create(5), 'A');
  for (const [target, batch] of [
    [{ ...scope(id), sellerId: owner.userId }, a],
    [{ ...scope(id), warehouseId: owner.userId }, a],
    [scope(id), other],
  ] as const) {
    await expect(reconcileLot(ctx.prisma, target, batch.id, 1)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  }
  const results = await Promise.allSettled(
    [a, b].map((batch) => reconcileLot(ctx.prisma, scope(id), batch.id, 4)),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results).toContainEqual(
    expect.objectContaining({
      status: 'rejected',
      reason: expect.objectContaining({ code: 'OUT_OF_STOCK' }),
    }),
  );
  expect(await review(id)).toEqual([
    { physical: 5, pending_review: 1, identified: 4, status: 'pending_review' },
  ]);
  await ctx
    .http()
    .patch(`${products}/${id}`)
    .set(owner.auth)
    .send({ catalogProductId: null })
    .expect(200);
  expect(await review(id)).toEqual([
    { physical: 5, pending_review: 5, identified: 0, status: 'pending_review' },
  ]);
});

it('separates PF1 sizes and preserves their LOT history after product removal', async () => {
  const { body } = await ctx
    .http()
    .post(products.replace(/\/products$/, '/shop/catalog/form'))
    .set(owner.auth)
    .send({
      name: 'Mask',
      status: 'active',
      variants: [
        { label: '50 ml', priceGrosze: 900, stockQuantity: 3 },
        { label: '100 ml', priceGrosze: 1500, stockQuantity: 6 },
      ],
    })
    .expect(201);
  const [small, large] = body.ids;
  const batch = await lot(small, 'X');
  await reconcileLot(ctx.prisma, scope(small), batch.id, 3);
  await replay();
  expect(await review(small)).toEqual([
    { physical: 3, pending_review: 0, identified: 3, status: 'counted' },
  ]);
  expect(await review(large)).toEqual([
    { physical: 6, pending_review: 6, identified: 0, status: 'pending_review' },
  ]);
  await expect(
    ctx.prisma.lot.update({ where: { id: batch.id }, data: { code: 'Y' } }),
  ).rejects.toThrow();
  await ctx.http().delete(`${products}/${small}`).set(owner.auth).expect(204);
  expect(await history(small)).toContainEqual({
    warehouseId: locationId,
    lotId: batch.id,
    quantityBefore: 3,
    quantityAfter: null,
  });
  expect(await history(large)).toHaveLength(1);
});
