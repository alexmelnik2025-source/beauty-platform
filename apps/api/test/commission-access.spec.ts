import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

it('only the owner can change either commission, even with report and team permissions', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const staff = await ctx
    .http()
    .post(base + '/staff')
    .set(owner.auth)
    .send({ displayName: 'Ola' })
    .expect(201);
  const list = base + '/reports/commissions';
  const url = list + '/' + staff.body.id;
  const rates = { commissionPercent: 45.5, productCommissionPercent: 10 };
  const saved = await ctx.http().put(url).set(owner.auth).send(rates).expect(200);
  expect(saved.body.staff[0]).toMatchObject(rates);
  for (const role of ['manager', 'staff'] as const) {
    const user = await signUp(ctx, role + '@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        locations: { create: [{ locationId }] },
        permissionOverrides: { viewReports: true, manageTeam: true },
      },
    });
    if (role === 'manager') {
      const read = await ctx.http().get(list).set(user.auth).expect(200);
      expect(read.body.staff[0]).toMatchObject(rates);
    }
    for (const body of [{ commissionPercent: null }, { productCommissionPercent: 90 }])
      await ctx.http().put(url).set(user.auth).send(body).expect(403);
    for (const body of [
      { commissionPercent: null },
      { productCommissionPercent: 90 },
      {
        ratePlan: {
          wholeMonth: true,
          steps: [
            { fromGrosze: 0, percent: 45 },
            { fromGrosze: 10000, percent: 50 },
          ],
        },
      },
    ]) {
      await ctx.http().patch(url).set(user.auth).send(body).expect(403);
    }
  }
  const after = await ctx.http().get(list).set(owner.auth).expect(200);
  expect(after.body).toEqual(saved.body);
});
