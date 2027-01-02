import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

const link = (user: SignedInUser, id = salon.otherStaffId, base = salon.base) =>
  ctx.http().put(`${base}/staff/${id}/link-me`).set(user.auth);

it.each(['owner', 'manager'] as const)(
  'links the %s without an invitation and enables their goal',
  async (role) => {
    const user = salon[role];
    const { base, otherStaffId } = salon;
    const visit = await bookInSalon(ctx, { ...salon, staffId: otherStaffId }, at(dayAhead(1), 11));
    const linked = await link(user).expect(200);
    expect(linked.body).toMatchObject({ id: otherStaffId, userId: user.userId });
    expect((await link(user).expect(200)).body).toEqual(linked.body);
    expect(await ctx.prisma.invitation.count()).toBe(0);
    const roster = await ctx.http().get(`${base}/staff`).set(user.auth).expect(200);
    expect(roster.body).toContainEqual(linked.body);
    const ownVisit = await ctx
      .http()
      .get(`${base}/appointments/${visit.id}`)
      .set(user.auth)
      .expect(200);
    expect(ownVisit.body.staff.id).toBe(linked.body.id);
    const goal = { amountGrosze: 250000, version: 0 };
    await ctx.http().put(`${base}/my-analysis/goal`).set(user.auth).send(goal).expect(200);
    expect(
      (await ctx.http().get(`${base}/my-analysis`).set(user.auth).expect(200)).body,
    ).toMatchObject({
      own: true,
      staffName: linked.body.displayName,
      goal: { ...goal, version: 1 },
    });
  },
);

it('never transfers an occupied profile and ignores a supplied account id', async () => {
  const { owner, manager, staffId, kasia } = salon;
  expectError((await link(owner, staffId).expect(409)).body, 'STAFF_ALREADY_LINKED');
  expect(await ctx.prisma.staffMember.findUnique({ where: { id: staffId } })).toMatchObject({
    userId: kasia.userId,
  });
  const result = await link(manager).send({ userId: owner.userId }).expect(200);
  expect(result.body.userId).toBe(manager.userId);
});

it.each(['specialist', 'specialist_pro', 'reception'] as const)(
  'rejects %s even with delegated team management',
  async (staffAccess) => {
    const { kasia, locationId, orgId } = salon;
    await ctx.prisma.membership.update({
      where: { userId_organizationId: { userId: kasia.userId, organizationId: orgId } },
      data: {
        staffAccess,
        locations: { create: { locationId } },
        permissionOverrides: { manageTeam: staffAccess === 'specialist_pro' },
      },
    });
    await link(kasia).expect(403);
  },
);

it('isolates locations and organizations, with one profile per location for the owner', async () => {
  const { owner, manager, orgId, base } = salon;
  const locations = `/v1/organizations/${orgId}/locations`;
  const second = await ctx
    .http()
    .post(locations)
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Studio B' })
    .expect(201);
  const other = await ctx.prisma.staffMember.create({
    data: { locationId: second.body.id, displayName: 'Jan' },
  });
  const otherBase = `${locations}/${other.locationId}`;
  await link(manager, other.id, otherBase).expect(404);
  await link(owner, other.id, base).expect(404);
  const stranger = await signUp(ctx, 'outside@example.com');
  const foreign = await createOrgWithLocation(ctx, stranger, 'Studio C');
  const profile = await ctx.prisma.staffMember.create({
    data: { locationId: foreign.locationId, displayName: 'Ewa' },
  });
  await link(
    owner,
    profile.id,
    `/v1/organizations/${foreign.orgId}/locations/${foreign.locationId}`,
  ).expect(404);
  await link(owner, profile.id).expect(404);
  await link(stranger).expect(404);
  await link(owner, other.id, otherBase).expect(200);
  await link(owner).expect(200);
});

it('clears the link on removal and rejects the former manager', async () => {
  const { manager, owner, orgId, otherStaffId } = salon;
  await link(manager).expect(200);
  const membership = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: manager.userId, organizationId: orgId },
  });
  await ctx
    .http()
    .delete(`/v1/organizations/${orgId}/members/${membership.id}`)
    .set(owner.auth)
    .expect(204);
  await link(manager).expect(404);
  expect(await ctx.prisma.staffMember.findUnique({ where: { id: otherStaffId } })).toMatchObject({
    userId: null,
  });
});

it('lets only one person claim a profile concurrently', async () => {
  const { owner, manager, otherStaffId } = salon;
  const results = await Promise.all([link(owner), link(manager)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = results[0].status === 200 ? owner : manager;
  expect(await ctx.prisma.staffMember.findUnique({ where: { id: otherStaffId } })).toMatchObject({
    userId: winner.userId,
  });
});

it('serializes retries and refuses a different profile for the same account', async () => {
  const { owner, locationId, otherStaffId } = salon;
  const [a, b] = await Promise.all([link(owner).expect(200), link(owner).expect(200)]);
  expect(a.body).toEqual(b.body);
  expect(
    await ctx.prisma.auditLog.count({ where: { entityId: otherStaffId, action: 'staff.updated' } }),
  ).toBe(1);
  const other = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Eva' } });
  expectError((await link(owner, other.id).expect(409)).body, 'STAFF_ALREADY_LINKED');
});

const invite = () =>
  ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/invitations`)
    .set(salon.owner.auth)
    .send({
      email: 'join@example.com',
      role: 'staff',
      staffMemberId: salon.otherStaffId,
      locationIds: [salon.locationId],
    });

it('keeps a pending invitation until cancelled', async () => {
  const { owner, manager, orgId } = salon;
  const invitation = await invite().expect(201);
  await link(manager).expect(409);
  await ctx
    .http()
    .delete(`/v1/organizations/${orgId}/invitations/${invitation.body.id}`)
    .set(owner.auth)
    .expect(204);
  await link(manager).expect(200);
  await invite().expect(409);
});

it('cannot create a pending invitation and a self-link at the same time', async () => {
  const [invitation, result] = await Promise.all([invite(), link(salon.manager)]);
  expect([
    [201, 409],
    [409, 200],
  ]).toContainEqual([invitation.status, result.status]);
});

it('allows a free profile after an invitation expires', async () => {
  const invitation = await invite().expect(201);
  await ctx.prisma.invitation.update({
    where: { id: invitation.body.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await link(salon.owner).expect(200);
});

it('links only one of two profiles requested concurrently by the same manager', async () => {
  const { manager, locationId } = salon;
  const other = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Ola' } });
  const results = await Promise.all([link(manager), link(manager, other.id)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await ctx.prisma.staffMember.count({ where: { locationId, userId: manager.userId } }),
  ).toBe(1);
});

it('cannot leave a profile linked when removal races with self-linking', async () => {
  const { manager, owner, orgId, otherStaffId } = salon;
  const membership = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: manager.userId, organizationId: orgId },
  });
  const [result] = await Promise.all([
    link(manager),
    ctx
      .http()
      .delete(`/v1/organizations/${orgId}/members/${membership.id}`)
      .set(owner.auth)
      .expect(204),
  ]);
  expect([200, 404]).toContain(result.status);
  expect(await ctx.prisma.staffMember.findUnique({ where: { id: otherStaffId } })).toMatchObject({
    userId: null,
  });
});
