import { afterAll, beforeAll, expect, it } from 'vitest';
import { reconcileLot } from '../src/shop/stock-lots';
import { dossier } from './cosmetics-fixture';
import {
  createOrgWithLocation,
  createTestApp,
  openPanel,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin, createOffer, openSalon } from './market-fixture';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

it('limits all platform reads and decisions to platform administrators', async () => {
  await resetState(ctx);
  const admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  const owner = await signUp(ctx, 'owner@example.com');
  const salon = await openSalon(ctx, owner, 'Studio');
  const { locationId, orgId, sellerId } = salon;
  const staff = await signUp(ctx, 'staff@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staff.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  const other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Other');
  const client = await clientLogin(ctx, 'client@example.com');

  const { id: productId } = await createOffer(ctx, salon, 'Mask', 2500);
  const { variantId } = await ctx.prisma.sellerOffer.findUniqueOrThrow({
    where: { legacyProductId: productId },
  });
  const lot = await ctx.prisma.lot.create({
    data: { variantId: variantId!, code: 'A', manufacturer: 'Lab', paoMonths: 6 },
  });
  await reconcileLot(ctx.prisma, { warehouseId: locationId, sellerId, productId }, lot.id, 2);
  const { body: check } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/sellers/${sellerId}/offers/${productId}/compliance`)
    .set(owner.auth)
    .send({ lotId: lot.id, country: 'PL', version: 0, dossier })
    .expect(201);
  const failed = await ctx.prisma.notificationOutbox.create({
    data: { status: 'failed', type: 'client_confirmation', payload: {}, dedupeKey: 'failed' },
  });

  const base = '/v1/admin';
  const sellers = base + '/sellers';
  const status = sellers + '/' + sellerId + '/status';
  const history = sellers + '/' + sellerId + '/history';
  const cosmetic = base + '/cosmetics/' + check.id;
  const outbox = base + '/outbox';
  const retry = { ids: [failed.id] };
  const approve = {
    version: 1,
    status: 'approved',
    labelChecked: true,
    validUntil: new Date(Date.now() + 3600000).toISOString(),
  };
  const block = { version: 2, status: 'blocked', reason: 'Wrong number' };

  const actions = [
    ['get', base + '/salons'],
    ['get', base + '/salons/' + locationId],
    ['get', base + '/system'],
    ['get', outbox],
    ['get', outbox + '/failed'],
    ['post', outbox + '/retry', retry],
    ['get', base + '/locations/currency-review'],
    ['get', cosmetic],
    ['patch', cosmetic, approve],
    ['patch', cosmetic, { version: 1, status: 'rejected' }],
    ['get', sellers],
    ['get', history],
    ['patch', status, block],
    ['patch', status, { version: 2, status: 'verified' }],
  ] as const;

  for (const [role, auth, hidden, denied] of [
    ['guest', {}, 401, 401],
    ['client', client, 401, 401],
    ['staff', staff.auth, 404, 403],
    ['owner', owner.auth, 404, 403],
    ['other owner', other.auth, 404, 403],
  ] as const) {
    for (const [method, path, body] of actions) {
      const request = ctx.http()[method](path).set(auth);
      if (body) request.send(body);
      const response = await request;
      expect(response.status, `${role} ${method} ${path}`).toBe(
        path.startsWith(sellers) ? denied : hidden,
      );
    }
  }

  expect(await ctx.prisma.notificationOutbox.findUnique({ where: { id: failed.id } })).toEqual(
    failed,
  );
  expect(await ctx.prisma.cosmeticCompliance.findUnique({ where: { id: check.id } })).toMatchObject(
    { status: 'pending', version: 1 },
  );
  expect(await ctx.prisma.seller.findUnique({ where: { id: sellerId } })).toMatchObject({
    status: 'verified',
    version: 2,
  });
  expect(
    await ctx.prisma.auditLog.count({
      where: { action: { in: ['cosmetic.reviewed', 'seller.status_changed'] } },
    }),
  ).toBe(0);

  for (const [method, path] of actions) {
    if (method === 'get') await ctx.http().get(path).set(admin.auth).expect(200);
  }
  await ctx
    .http()
    .post(outbox + '/retry')
    .set(admin.auth)
    .send(retry)
    .expect(200, { requeued: 1 });
  await ctx.http().patch(cosmetic).set(admin.auth).send(approve).expect(200);
  await ctx
    .http()
    .patch(cosmetic)
    .set(admin.auth)
    .send({ version: 2, status: 'rejected' })
    .expect(200);
  await ctx.http().patch(status).set(admin.auth).send(block).expect(200);
  await ctx
    .http()
    .patch(status)
    .set(admin.auth)
    .send({ version: 3, status: 'verified' })
    .expect(200);
});
