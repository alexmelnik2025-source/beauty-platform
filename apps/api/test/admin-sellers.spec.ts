import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import type { Prisma } from '../src/generated/prisma/client';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  LOCATION,
  openPanel,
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
  await openPanel(ctx, admin);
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

it('rejects missing, blank and oversized reasons, invalid decisions and stale profile versions without an audit entry', async () => {
  for (const body of [
    { status: 'blocked' },
    { status: 'blocked', reason: '  ' },
    { status: 'blocked', reason: 'x'.repeat(5000) },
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
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true },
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
    expect(
      await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    ).toMatchObject({ marketVerified: visible });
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

async function pauseApproval(tx: Prisma.TransactionClient, version: number) {
  await tx.$executeRaw`LOCK TABLE seller_country IN SHARE MODE`;
  const review = change({ status: 'verified', version }).then((r) => r);
  await vi.waitFor(async () => {
    expect(
      await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND relation = 'seller_country'::regclass`,
    ).toHaveLength(1);
  });
  return { review };
}

it('does not grant a country from a repeated approval when a new profile was submitted during review', async () => {
  await submit().expect(200);
  await change({ status: 'verified', version: 2 }).expect(200);
  await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { country: 'DE' } });
  const { review } = await ctx.prisma.$transaction(async (tx) => {
    // Let the owner submit a new revision between the reviewer's read and country grant.
    const { review } = await pauseApproval(tx, 3);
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

it('grants only the remaining salon country when a salon is deleted during approval', async () => {
  const other = await ctx.prisma.location.create({
    data: {
      organizationId: salon.orgId,
      ...LOCATION,
      name: 'Berlin',
      slug: 'berlin',
      country: 'DE',
      currency: 'EUR',
      city: 'Berlin',
      postalCode: '10115',
    },
  });
  await ctx.prisma.sellerLocation.create({
    data: { organizationId: salon.orgId, sellerId: id, locationId: other.id },
  });
  await submit().expect(200);

  const { review } = await ctx.prisma.$transaction(async (tx) => {
    // Commit the deletion while the reviewer is waiting to write the grants.
    const { review } = await pauseApproval(tx, 2);
    await tx.location.delete({ where: { id: salon.locationId } });
    return { review };
  });

  expect((await review).status).toBe(200);
  expect(await ctx.prisma.sellerCountry.findMany({ where: { sellerId: id } })).toEqual([
    { sellerId: id, countryCode: 'DE' },
  ]);
});

it('records a single decision when two administrators approve the same submission', async () => {
  const second = await signUp(ctx, 'second@example.com', 'Second Admin');
  await openPanel(ctx, second);
  const config = ctx.app.get<AppConfig>(APP_CONFIG);
  const original = config.PLATFORM_ADMIN_EMAILS;
  config.PLATFORM_ADMIN_EMAILS = [...original, second.email];
  onTestFinished(() => {
    config.PLATFORM_ADMIN_EMAILS = original;
  });
  await submit().expect(200);
  const approval = { status: 'verified', version: 2 };
  const results = await Promise.all([change(approval), change(approval, second)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await history().expect(200)).body).toMatchObject([
    { status: 'verified', actor: results[0].status === 200 ? 'Platform Admin' : 'Second Admin' },
  ]);
  expect(await ctx.prisma.sellerCountry.findMany({ where: { sellerId: id } })).toEqual([
    { sellerId: id, countryCode: 'PL' },
  ]);
});

it('backfills only verified locations and keeps shared access until the last verification ends', async () => {
  const { locationId, orgId: organizationId } = salon;
  const second = await ctx.prisma.location.create({
    data: { organizationId, ...LOCATION, country: 'PL', name: 'South', slug: 'south' },
  });
  const unrelated = await ctx.prisma.location.create({
    data: { organizationId, ...LOCATION, country: 'PL', name: 'North', slug: 'north' },
  });
  const foreign = await createOrgWithLocation(
    ctx,
    await signUp(ctx, 'foreign@example.com'),
    'Other',
  );
  await ctx.prisma.sellerLocation.create({
    data: { organizationId, sellerId: id, locationId: second.id },
  });
  const other = await ctx.prisma.seller.create({
    data: {
      organizationId,
      name: 'Other seller',
      status: 'verified',
      locations: { create: { locationId } },
    },
  });
  const verified = async () =>
    (
      await ctx.prisma.location.findMany({
        where: { marketVerified: true },
        select: { id: true },
      })
    )
      .map((l) => l.id)
      .sort();
  const sql = readFileSync(
    'prisma/migrations/20270103191000_seller_verified/migration.sql',
    'utf8',
  ).split(';')[0]!;
  await ctx.prisma.$executeRawUnsafe(sql);
  await ctx.prisma.$executeRawUnsafe(sql);
  expect(await verified()).toEqual([locationId]);
  await change({ status: 'verified', version: 1 }).expect(200);
  expect(await verified()).toEqual([locationId, second.id].sort());
  await change({ status: 'blocked', version: 2, reason: 'Review' }).expect(200);
  expect(await verified()).toEqual([locationId]);
  await ctx
    .http()
    .patch(base + '/' + other.id + '/status')
    .set(admin.auth)
    .send({ status: 'blocked', version: 1, reason: 'Review' })
    .expect(200);
  expect(await verified()).toEqual([]);
  for (const id of [unrelated.id, foreign.locationId])
    expect(await ctx.prisma.location.findUniqueOrThrow({ where: { id } })).toMatchObject({
      marketVerified: false,
    });
});

it('withdraws form permission on a new pending revision and rolls back stale approvals', async () => {
  const settings = () =>
    ctx
      .http()
      .get(
        '/v1/organizations/' +
          salon.orgId +
          '/locations/' +
          salon.locationId +
          '/shop/catalog/form',
      )
      .set(owner.auth)
      .expect(200);
  await change({ status: 'verified', version: 1 }).expect(200);
  expect((await settings()).body.marketVerified).toBe(true);
  await ctx
    .http()
    .put('/v1/organizations/' + salon.orgId + '/sellers/' + id + '/profile')
    .set(owner.auth)
    .send({ ...submission, version: 2 })
    .expect(200);
  await change({ status: 'verified', version: 2 }).expect(409);
  expect((await settings()).body.marketVerified).toBe(false);
});

const requests = base + '/catalog-requests';
const listNames = (user = admin) => ctx.http().get(requests).set(user.auth);
const decide = (requestId: string, status: string, user = admin) =>
  ctx
    .http()
    .patch(requests + '/' + requestId)
    .set(user.auth)
    .send({ status });
const offer = {
  name: 'Wax 50 ml',
  ean: '5901234123457',
  status: 'active',
  priceGrosze: 1250,
  stockQuantity: 3,
  inSalonShop: true,
};
const save = (user = owner, item: object = offer, locationId = salon.locationId) =>
  ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations/' + locationId + '/shop/catalog/form')
    .set(user.auth)
    .send(item);
const createCard = () =>
  ctx.prisma.catalogProduct.create({ data: { name: 'Clay 50 ml', ean: offer.ean } });

it('queues concurrent name conflicts once, then accepts the matching offer without changing the card', async () => {
  const card = await createCard();
  const pending = { status: 'pending', ids: [] };
  await Promise.all([save().expect(201, pending), save().expect(201, pending)]);
  expect(await ctx.prisma.product.count()).toBe(0);
  expect(await ctx.prisma.stockMovement.count()).toBe(0);
  const { body } = await listNames().expect(200);
  expect(body).toEqual([
    {
      id: expect.any(String),
      location: expect.any(String),
      ean: offer.ean,
      name: offer.name,
      cardName: card.name,
    },
  ]);
  const requestId = body[0].id;
  await decide(requestId, 'pending').expect(400);
  await Promise.all([
    decide(requestId, 'approved').expect(200),
    decide(requestId.toUpperCase(), 'approved').expect(200),
  ]);
  expect(
    await ctx.prisma.auditLog.count({ where: { entityId: requestId, action: 'catalog.review' } }),
  ).toBe(2);
  await decide(requestId, 'rejected').expect(409);
  expect((await listNames().expect(200)).body).toEqual([]);
  await save(owner, { ...offer, name: 'Wax 100 ml' }).expect(409);
  expect(await ctx.prisma.product.count()).toBe(0);
  await save().expect(201);
  expect(await ctx.prisma.catalogProduct.findMany()).toEqual([card]);
  expect(await ctx.prisma.product.findMany()).toMatchObject([
    { catalogProductId: card.id, priceGrosze: 1250, stockQuantity: 3 },
  ]);
  expect(await ctx.prisma.stockMovement.count()).toBe(1);
  const other = await ctx.prisma.location.create({
    data: {
      ...LOCATION,
      country: 'PL',
      organizationId: salon.orgId,
      slug: 'second',
      name: 'Second',
    },
  });
  await save(owner, offer, other.id).expect(201, pending);
  expect((await listNames().expect(200)).body).toMatchObject([{ location: 'Second' }]);
});

it('limits submissions to authorized shop staff and decisions to platform admins', async () => {
  await createCard();
  const member = await signUp(ctx, 'member@example.com');
  const foreign = await signUp(ctx, 'foreign@example.com');
  await createOrgWithLocation(ctx, foreign, 'Other studio');
  const other = await ctx.prisma.location.create({
    data: { ...LOCATION, country: 'PL', organizationId: salon.orgId, slug: 'north', name: 'North' },
  });
  const membership = await ctx.prisma.membership.create({
    data: {
      organizationId: salon.orgId,
      userId: member.userId,
      role: 'manager',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  const where = { id: membership.id };
  await save(member, offer, other.id).expect(404);
  await save(foreign).expect(404);
  await save(member).expect(201);
  const [{ id: requestId }] = (await listNames().expect(200)).body;
  await ctx.http().get(requests).expect(401);
  for (const user of [owner, member, foreign]) {
    await listNames(user).expect(403);
    await decide(requestId, 'approved', user).expect(403);
  }
  for (const staffAccess of ['reception', 'specialist', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({ where, data: { role: 'staff', staffAccess } });
    await save(member).expect(403);
    await listNames(member).expect(403);
    await decide(requestId, 'approved', member).expect(403);
  }
  await ctx.prisma.membership.update({
    where,
    data: { permissionOverrides: { manageShop: true } },
  });
  await save(member).expect(201, { status: 'pending', ids: [] });
  await decide(requestId, 'approved', member).expect(403);
  await ctx.prisma.membership.delete({ where });
  await save(member).expect(404);
  await listNames(member).expect(403);
  await decide(requestId, 'rejected').expect(200);
  await save().expect(409);
  expect((await listNames().expect(200)).body).toEqual([]);
  expect(await ctx.prisma.product.count()).toBe(0);
});

it('cannot approve an obsolete match or override an unrelated volume review', async () => {
  const card = await createCard();
  await save().expect(201);
  const [{ id: requestId }] = (await listNames().expect(200)).body;
  await ctx.prisma.catalogProduct.update({ where: { id: card.id }, data: { name: 'Paste 50 ml' } });
  await decide(requestId, 'approved').expect(409);
  await decide(requestId, 'rejected').expect(200);
  await save(owner, { ...offer, name: 'Wax 200 ml' }).expect(409);
  const [volume] = await ctx.prisma.$queryRaw<
    { id: string }[]
  >`SELECT id FROM catalog_request WHERE reason='volume'`;
  await decide(volume!.id, 'approved').expect(404);
  expect((await listNames().expect(200)).body).toEqual([]);
});
