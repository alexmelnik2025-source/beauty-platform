import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** The salon's brand colour: only the owner chooses it, clients get it with the salon. */
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
});

const url = () => `/v1/organizations/${orgId}/locations/${locationId}`;
const patch = (user: SignedInUser, body: object) =>
  ctx.http().patch(url()).set(user.auth).send(body);
const row = () => ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });

it('is none at first; the owner sets it, clears it, and the change log names it', async () => {
  const before = await ctx.http().get(url()).set(owner.auth).expect(200);
  expect(before.body.brandColor).toBeNull();

  const set = await patch(owner, { version: 1, brandColor: '#A72B61' }).expect(200);
  expect(set.body).toMatchObject({ brandColor: '#A72B61', version: 2 });
  const entry = await ctx.prisma.auditLog.findFirstOrThrow({
    where: { action: 'location.updated', entityId: locationId },
  });
  expect(entry).toMatchObject({
    actorUserId: owner.userId,
    metadata: { fields: ['brandColor'] },
  });
  const log = await ctx
    .http()
    .get(`/v1/organizations/${orgId}/audit-log`)
    .set(owner.auth)
    .expect(200);
  expect(JSON.stringify(log.body.items[0])).toContain('brandColor');

  // Another setting saved by an app that does not know the colour keeps it.
  const other = await patch(owner, { version: 2, askNote: false }).expect(200);
  expect(other.body.brandColor).toBe('#A72B61');

  // Black is the same as no colour.
  const black = await patch(owner, { version: 3, brandColor: '#111111' }).expect(200);
  expect(black.body.brandColor).toBeNull();
  await patch(owner, { version: 4, brandColor: '#F8E492' }).expect(200);
  await patch(owner, { version: 5, brandColor: null }).expect(200);
  expect((await row()).brandColor).toBeNull();
});

it.each(['#a72b61', '#123456', 'A72B61', 'red', '', 7])('refuses %j', async (brandColor) => {
  const res = await patch(owner, { version: 1, brandColor }).expect(400);
  expectError(res.body, 'VALIDATION_ERROR');
  expect(await row()).toMatchObject({ brandColor: null, version: 1 });
});

it('is refused to a manager and to staff, even with the right to the settings', async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  const staff = await signUp(ctx, 'staff@example.com');
  for (const [user, role] of [
    [manager, 'manager'],
    [staff, 'staff'],
  ] as const)
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        permissionOverrides: { manageSettings: true },
        locations: { create: [{ locationId }] },
      },
    });
  for (const user of [manager, staff]) {
    // Nothing of the request is saved, not even what the person may change.
    for (const brandColor of ['#086965', null])
      expectError(
        (await patch(user, { version: 1, askNote: false, brandColor }).expect(403)).body,
        'FORBIDDEN',
      );
  }
  expect(await row()).toMatchObject({ brandColor: null, askNote: true, version: 1 });
  await patch(manager, { version: 1, askNote: false }).expect(200);
  // They do see it: the salon app shows the salon as it is.
  await patch(owner, { version: 2, brandColor: '#086965' }).expect(200);
  const seen = await ctx.http().get(url()).set(staff.auth).expect(200);
  expect(seen.body.brandColor).toBe('#086965');
});

it('does not reach another salon', async () => {
  const stranger = await signUp(ctx, 'stranger@example.com');
  await createOrgWithLocation(ctx, stranger, 'Other');
  await patch(stranger, { version: 1, brandColor: '#086965' }).expect(404);
  expect((await row()).brandColor).toBeNull();
});
