import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import {
  createOrgWithLocation,
  LOCATION,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin, createOffer, openSalon, type Auth, type Salon } from './market-fixture';

const path = '/v1/client/market/favorites';
const email = 'ola.favorites@example.invalid';
let ctx: TestContext;
let client: Auth;
let salon: Salon;
let card: string;
let other: string;

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen(0, '127.0.0.1');
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  const account = await signUp(ctx, 'shop@example.invalid');
  salon = await openSalon(ctx, account, 'North');
  const comb = await createOffer(ctx, salon, 'Comb', 1200);
  const brush = await createOffer(ctx, salon, 'Brush', 2400);
  card = 'catalog-' + comb.catalogProductId;
  other = 'catalog-' + brush.catalogProductId;
  client = await clientLogin(ctx, email);
});

async function list(auth = client) {
  const { body } = await ctx.http().get(path).set(auth).expect(200);
  expect(registeredResponseSchema('MarketFavorites').safeParse(body).success).toBe(true);
  return body.ids as string[];
}
const add = (key: string, auth = client) =>
  ctx
    .http()
    .put(path + '/' + key)
    .set(auth);
const remove = (key: string, auth = client) =>
  ctx
    .http()
    .delete(path + '/' + key)
    .set(auth);
const merge = (ids: string[], importId = randomUUID(), auth = client) =>
  ctx
    .http()
    .post(path + '/import')
    .set(auth)
    .send({ ids, importId });

it('shares hearts between sessions of one client, never with a second client', async () => {
  const second = await clientLogin(ctx, email);
  const stranger = await clientLogin(ctx, 'bob.favorites@example.invalid');
  await Promise.all([add(card).expect(204), add(card, second).expect(204), add(other).expect(204)]);
  expect((await list(second)).sort()).toEqual([card, other].sort());
  expect(await list(stranger)).toEqual([]);
  await remove(card, stranger).expect(204);
  await add(other, stranger).expect(204);
  expect(await list()).toHaveLength(2);
  await Promise.all([remove(other).expect(204), remove(other, second).expect(204)]);
  expect(await list()).toEqual([card]);
  expect(await list(stranger)).toEqual([other]);
});

it('merges once, without duplicates or resurrecting a removal after a lost response', async () => {
  await add(other).expect(204);
  const id = randomUUID();
  const ids = [card, card, other, 'catalog-' + randomUUID()];
  await Promise.all([merge(ids, id).expect(204), merge(ids, id).expect(204)]);
  expect((await list()).sort()).toEqual([card, other].sort());
  await remove(card).expect(204);
  await merge(ids, id).expect(204);
  expect(await list()).toEqual([other]);
  const stranger = await clientLogin(ctx, 'bob.favorites@example.invalid');
  await merge([card], id, stranger).expect(204);
  expect(await list(stranger)).toEqual([card]);
});

it('keeps standalone salon keys, skips unpublished products and allows removal after withdrawal', async () => {
  const { id } = await ctx.prisma.product.findFirstOrThrow({
    where: { catalogProductId: card.slice(8) },
  });
  await ctx.prisma.product.update({
    where: { id },
    data: { catalogProductId: null, inMarketplace: false },
  });
  await ctx.prisma.product.updateMany({
    where: { catalogProductId: other.slice(8) },
    data: { active: false },
  });
  await add(other).expect(404);
  await merge([id, other]).expect(204);
  expect(await list()).toEqual([id]);
  await ctx.prisma.product.update({ where: { id }, data: { active: false } });
  await remove(id).expect(204);
  expect(await list()).toEqual([]);
});

it('requires a live client session even for the seller and rejects malformed or targeted imports', async () => {
  await add('bad').expect(400);
  await ctx
    .http()
    .post(path + '/import')
    .set(client)
    .send({ ids: [card], importId: randomUUID(), personId: randomUUID() })
    .expect(400);
  await ctx.http().post('/v1/client/auth/logout').set(client).expect(204);
  for (const auth of [client, salon.owner.auth]) {
    await ctx.http().get(path).set(auth).expect(401);
    await add(card, auth).expect(401);
    await remove(card, auth).expect(401);
    await merge([card], randomUUID(), auth).expect(401);
  }
  expect(await ctx.prisma.marketFavorite.count()).toBe(0);
});

it('never gives a team account access through its role, client permissions or branch', async () => {
  await add(card).expect(204);
  const employee = await signUp(ctx, 'team@example.invalid');
  const { auth, userId } = employee;
  const { orgId: organizationId, locationId } = salon;
  const denied = async () => {
    await ctx.http().get(path).set(auth).expect(401);
    await add(other, auth).expect(401);
    await remove(card, auth).expect(401);
    await merge([other], randomUUID(), auth).expect(401);
  };
  const membership = await ctx.prisma.membership.create({
    data: { organizationId, userId, role: 'manager', locations: { create: { locationId } } },
  });
  const where = { id: membership.id };
  await denied();
  for (const staffAccess of ['reception', 'specialist', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({
      where,
      data: {
        role: 'staff',
        staffAccess,
        permissionOverrides: { viewClientContacts: staffAccess !== 'specialist' },
      },
    });
    await denied();
  }
  const branch = await ctx
    .http()
    .post('/v1/organizations/' + organizationId + '/locations')
    .set(salon.owner.auth)
    .send({ ...LOCATION, name: 'South' })
    .expect(201);
  await ctx.prisma.membership.update({
    where,
    data: { locations: { deleteMany: {}, create: { locationId: branch.body.id } } },
  });
  await denied();
  await ctx.prisma.membership.delete({ where });
  await denied();
  await createOrgWithLocation(ctx, employee, 'Another company');
  await denied();
  expect(await list()).toEqual([card]);
});
