import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sellerSchema } from '../src/shop/sellers.schemas';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
});

const sellers = (orgId: string) => `/v1/organizations/${orgId}/sellers`;
const create = (orgId: string, input: object, key = randomUUID()) =>
  ctx.http().post(sellers(orgId)).set(owner.auth).set('Idempotency-Key', key).send(input);

async function secondLocation(orgId: string): Promise<string> {
  const { body } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/locations`)
    .set(owner.auth)
    .send(LOCATION)
    .expect(201);
  return body.id;
}

it('backfills one draft per location with products, even without booking, and preserves links on retry', async () => {
  const first = await createOrgWithLocation(ctx, owner, 'First');
  const second = await secondLocation(first.orgId);
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  await secondLocation(other.orgId); // No products.
  await ctx.prisma.product.createMany({
    data: [
      { locationId: first.locationId, name: 'A', priceGrosze: 10 },
      { locationId: first.locationId, name: 'B', priceGrosze: 20 },
      { locationId: second, name: 'C', priceGrosze: 30, active: false },
      { locationId: other.locationId, name: 'D', priceGrosze: 40 },
    ],
  });
  const sql = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261221012000_seller_drafts/migration.sql'),
    'utf8',
  );
  const backfill = sql.slice(sql.indexOf('WITH sources'), sql.indexOf('COMMIT;'));
  const products = await ctx.prisma.product.findMany({ orderBy: { id: 'asc' } });
  expect(await ctx.prisma.$executeRawUnsafe(backfill)).toBe(3);
  const rows = await ctx.prisma.seller.findMany({
    include: { locations: true },
    orderBy: { id: 'asc' },
  });
  expect(rows).toHaveLength(3);
  for (const [organizationId, locationId] of [
    [first.orgId, first.locationId],
    [first.orgId, second],
    [other.orgId, other.locationId],
  ]) {
    expect(rows).toContainEqual(
      expect.objectContaining({
        organizationId,
        status: 'draft',
        locations: [expect.objectContaining({ organizationId, locationId })],
      }),
    );
  }
  expect(await ctx.prisma.$executeRawUnsafe(backfill)).toBe(0);
  expect(
    await ctx.prisma.seller.findMany({ include: { locations: true }, orderBy: { id: 'asc' } }),
  ).toEqual(rows);
  expect(await ctx.prisma.product.findMany({ orderBy: { id: 'asc' } })).toEqual(products);
});

it('creates an independent draft once without a booking location or a client-supplied status', async () => {
  const { body: org } = await ctx
    .http()
    .post('/v1/organizations')
    .set(owner.auth)
    .send({ name: 'Online' })
    .expect(201);
  const input = { name: 'Independent' };
  await create(org.id, { ...input, status: 'verified' }).expect(400);
  await create(org.id, { ...input, organizationId: randomUUID() }).expect(400);
  await ctx.http().post(sellers(org.id)).set(owner.auth).send(input).expect(400);
  const key = randomUUID();
  const { body } = await create(org.id, input, key).expect(201);
  const seller = sellerSchema.parse(body);
  expect(seller).toMatchObject({
    ...input,
    organizationId: org.id,
    status: 'draft',
    version: 1,
    locationIds: [],
  });
  expect((await create(org.id, input, key).expect(201)).body).toEqual(seller);
  expect((await ctx.http().get(sellers(org.id)).set(owner.auth).expect(200)).body).toEqual([
    seller,
  ]);
  expect(
    (
      await ctx
        .http()
        .get(sellers(org.id) + '/' + seller.id)
        .set(owner.auth)
        .expect(200)
    ).body,
  ).toEqual(seller);
  expect(await ctx.prisma.location.count()).toBe(0);
  expect(
    await ctx.prisma.auditLog.count({
      where: { entityId: seller.id, actorUserId: owner.userId, action: 'seller.created' },
    }),
  ).toBe(1);
});

it('rejects foreign seller and location IDs even for an owner of both organizations', async () => {
  const a = await createOrgWithLocation(ctx, owner, 'One');
  const b = await createOrgWithLocation(ctx, owner, 'Two');
  const { body } = await create(a.orgId, { name: 'First', locationIds: [a.locationId] }).expect(
    201,
  );
  await ctx
    .http()
    .get(sellers(b.orgId) + '/' + body.id)
    .set(owner.auth)
    .expect(404);
  await create(b.orgId, { name: 'Mixed', locationIds: [b.locationId, a.locationId] }).expect(404);
  expect((await ctx.http().get(sellers(b.orgId)).set(owner.auth).expect(200)).body).toEqual([]);
  const outsider = await signUp(ctx, 'other@example.com');
  await ctx.http().get(sellers(a.orgId)).set(outsider.auth).expect(404);
  await ctx
    .http()
    .get(sellers(a.orgId) + '/' + body.id)
    .set(outsider.auth)
    .expect(404);
  await ctx.http().get(sellers(a.orgId)).expect(401);
  for (const organizationId of [a.orgId, b.orgId]) {
    await expect(
      ctx.prisma.sellerLocation.create({
        data: { organizationId, sellerId: body.id, locationId: b.locationId },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
});

it('requires active shop access to all linked locations, with unlinked shops reserved for owners', async () => {
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  const other = await secondLocation(orgId);
  const path = sellers(orgId);
  const { body: own } = await create(orgId, { name: 'One', locationIds: [locationId] }).expect(201);
  const { body: hidden } = await create(orgId, { name: 'Two', locationIds: [other] }).expect(201);
  const { body: both } = await create(orgId, {
    name: 'Both',
    locationIds: [locationId, other],
  }).expect(201);
  const { body: online } = await create(orgId, { name: 'Online' }).expect(201);
  expect(both.locationIds).toEqual([locationId, other].sort());
  expect((await ctx.http().get(path).set(owner.auth).expect(200)).body).toHaveLength(4);
  const member = await signUp(ctx, 'team@example.com');
  const { id } = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: member.userId,
      role: 'manager',
      locations: { create: { locationId } },
    },
  });
  const list = () => ctx.http().get(path).set(member.auth);
  expect((await list().expect(200)).body).toEqual([own]);
  expect(
    (
      await ctx
        .http()
        .get(path + '/' + own.id)
        .set(member.auth)
        .expect(200)
    ).body,
  ).toEqual(own);
  for (const seller of [hidden, both, online]) {
    await ctx
      .http()
      .get(path + '/' + seller.id)
      .set(member.auth)
      .expect(404);
  }
  await ctx
    .http()
    .post(path)
    .set(member.auth)
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'Shop' })
    .expect(403);
  await ctx.prisma.membership.update({ where: { id }, data: { role: 'staff' } });
  await list().expect(403);
  await ctx.prisma.membership.update({
    where: { id },
    data: { staffAccess: 'specialist_pro', permissionOverrides: { manageShop: true } },
  });
  expect((await list().expect(200)).body).toEqual([own]);
  await ctx.prisma.membership.update({ where: { id }, data: { status: 'invited' } });
  await list().expect(404);
});
