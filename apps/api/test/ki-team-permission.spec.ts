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

it('limits Pro team management to specialist profiles at assigned locations', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const pro = await signUp(ctx, 'pro@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Team');
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const base = `/v1/organizations/${orgId}`;
  const staff = `${base}/locations/${locationId}/staff`;
  const membership = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: pro.userId,
      role: 'staff',
      staffAccess: 'specialist_pro',
      locations: { create: { locationId } },
    },
  });
  const addColleague = () => ctx.http().post(staff).set(pro.auth).send({ displayName: 'Kasia' });
  await addColleague().expect(403);
  await ctx
    .http()
    .put(`${base}/members/${membership.id}/permissions`)
    .set(owner.auth)
    .send({
      version: membership.version,
      access: 'specialist_pro',
      staffCategoryId: null,
      overrides: { manageTeam: true },
    })
    .expect(200);
  const added = await addColleague().expect(201);
  const roster = await ctx.http().get(staff).set(pro.auth).expect(200);
  expect(roster.body).toContainEqual(
    expect.objectContaining({ id: added.body.id, displayName: 'Kasia' }),
  );
  for (const resource of ['members', 'invitations']) {
    await ctx.http().get(`${base}/${resource}`).set(pro.auth).expect(403);
  }
  await ctx
    .http()
    .get(`/v1/organizations/${other.orgId}/locations/${other.locationId}/staff`)
    .set(pro.auth)
    .expect(404);
});
