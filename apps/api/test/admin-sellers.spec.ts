import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { submission } from './seller-fixture';

const base = '/v1/admin/sellers';
let ctx: TestContext;
let owner: SignedInUser;
let admin: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let id: string;
const change = (body: object, user = admin) =>
  ctx
    .http()
    .patch(base + '/' + id + '/status')
    .set(user.auth)
    .send(body);
const history = (user = admin) =>
  ctx
    .http()
    .get(base + '/' + id + '/history')
    .set(user.auth);
const submit = () =>
  ctx
    .http()
    .put('/v1/organizations/' + salon.orgId + '/sellers/' + id + '/profile')
    .set(owner.auth)
    .send(submission);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  admin = await signUp(ctx, 'admin@example.com', 'Platform Admin');
  salon = await createOrgWithLocation(ctx, owner, 'Studio');
  const seller = await ctx.prisma.seller.create({
    data: {
      organizationId: salon.orgId,
      name: 'Shop',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  id = seller.id;
});

it('restricts the list, decisions and reasons to platform admins even for the seller owner', async () => {
  await ctx.http().get(base).expect(401);
  await ctx.http().get(base).set(owner.auth).expect(403);
  await change({ status: 'verified', version: 1 }, owner).expect(403);
  await change({ status: 'blocked', version: 1, reason: 'Test' }, owner).expect(403);
  await history(owner).expect(403);
  expect((await ctx.http().get(base).set(admin.auth).expect(200)).body).toMatchObject([
    {
      id,
      name: 'Shop',
      organization: { name: 'Studio' },
      status: 'draft',
      version: 1,
      profile: null,
    },
  ]);
});

it('rejects missing and blank reasons, invalid decisions and stale profile versions without an audit entry', async () => {
  for (const body of [
    { status: 'blocked' },
    { status: 'blocked', reason: '  ' },
    { status: 'pending' },
    { status: 'verified', actorUserId: owner.userId },
  ])
    await change({ ...body, version: 1 }).expect(400);
  await submit().expect(200);
  await change({ status: 'verified', version: 1 }).expect(409);
  expect((await history().expect(200)).body).toEqual([]);
  expect((await ctx.http().get(base).set(admin.auth).expect(200)).body).toMatchObject([
    { id, status: 'pending', version: 2, profile: { legalName: submission.legalName } },
  ]);
});

it('audits both decisions and changes Market visibility without closing the salon shop', async () => {
  const { locationId, slug, orgId } = salon;
  await submit().expect(200);
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true, marketVerified: true },
  });
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Clay', createdByLocationId: locationId },
  });
  const product = await ctx.prisma.product.create({
    data: {
      locationId,
      name: 'Clay',
      country: 'PL',
      currency: 'PLN',
      priceGrosze: 1000,
      inSalonShop: true,
      inMarketplace: true,
      catalogProductId: card.id,
    },
  });
  const market = '/v1/public/shop/products';
  const check = async (visible: boolean) => {
    const { body } = await ctx.http().get(market).expect(200);
    expect(body.products).toHaveLength(visible ? 1 : 0);
    await ctx
      .http()
      .get(market + '/' + product.catalogProductId)
      .expect(visible ? 200 : 404);
    const shop = await ctx
      .http()
      .get('/v1/public/locations/' + slug + '/products')
      .expect(200);
    expect(shop.body.products).toMatchObject([{ id: product.id, inMarketplace: visible }]);
  };
  const permissions = () => ctx.prisma.sellerCountry.findMany({ where: { sellerId: id } });
  expect(await permissions()).toEqual([]);
  await check(false);
  await change({ status: 'verified', version: 2 }).expect(200, { status: 'verified', version: 3 });
  expect(await permissions()).toEqual([{ sellerId: id, countryCode: 'PL' }]);
  await check(true);
  await change({ status: 'verified', version: 3 }).expect(200, { status: 'verified', version: 3 });
  expect(await permissions()).toEqual([{ sellerId: id, countryCode: 'PL' }]);
  await check(true);
  await change({ status: 'blocked', version: 3, reason: '  Wrong number  ' }).expect(200, {
    status: 'blocked',
    version: 4,
  });
  await change({ status: 'verified', version: 3 }).expect(409);
  await check(false);

  const entries = await ctx.prisma.auditLog.findMany({
    where: {
      organizationId: orgId,
      entityType: 'seller',
      entityId: id,
      action: 'seller.status_changed',
    },
    orderBy: { createdAt: 'asc' },
  });
  expect(entries).toMatchObject([
    {
      actorUserId: admin.userId,
      createdAt: expect.any(Date),
      metadata: { previousStatus: 'pending', status: 'verified', version: 3 },
    },
    {
      actorUserId: admin.userId,
      createdAt: expect.any(Date),
      metadata: {
        previousStatus: 'verified',
        status: 'blocked',
        version: 4,
        reason: 'Wrong number',
      },
    },
  ]);
  expect((await history().expect(200)).body).toMatchObject([
    {
      actor: 'Platform Admin',
      createdAt: entries[1]!.createdAt.toISOString(),
      status: 'blocked',
      reason: 'Wrong number',
    },
    { actor: 'Platform Admin', createdAt: entries[0]!.createdAt.toISOString(), status: 'verified' },
  ]);
  await change({ status: 'verified', version: 4 }).expect(200);
  await check(true);
});

it('does not grant a country from a repeated approval when a new profile was submitted during review', async () => {
  await submit().expect(200);
  await change({ status: 'verified', version: 2 }).expect(200);
  await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { country: 'DE' } });
  const { review } = await ctx.prisma.$transaction(async (tx) => {
    // Let the owner submit a new revision between the reviewer's read and country grant.
    await tx.$executeRaw`LOCK TABLE seller_country IN SHARE MODE`;
    const review = change({ status: 'verified', version: 3 }).then((r) => r);
    await vi.waitFor(async () => {
      expect(
        await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND relation = 'seller_country'::regclass`,
      ).toHaveLength(1);
    });
    await ctx
      .http()
      .put('/v1/organizations/' + salon.orgId + '/sellers/' + id + '/profile')
      .set(owner.auth)
      .send({ ...submission, version: 3, legalName: 'New profile' })
      .expect(200);
    return { review };
  });
  const result = await review;
  expect(result.status).toBe(409);
  expect(result.body.error.code).toBe('VERSION_CONFLICT');
  expect(await ctx.prisma.seller.findUnique({ where: { id } })).toMatchObject({
    status: 'pending',
    version: 4,
  });
  expect(await ctx.prisma.sellerCountry.findMany({ where: { sellerId: id } })).toEqual([
    { sellerId: id, countryCode: 'PL' },
  ]);
  expect((await history().expect(200)).body).toHaveLength(1);
});

it('requires sign-in for every seller decision and history request', async () => {
  await ctx
    .http()
    .get(base + '/' + id + '/history')
    .expect(401);
  await ctx
    .http()
    .patch(base + '/' + id + '/status')
    .send({ status: 'verified', version: 1 })
    .expect(401);
  expect(await ctx.prisma.sellerCountry.count()).toBe(0);
  expect((await history().expect(200)).body).toEqual([]);
});
