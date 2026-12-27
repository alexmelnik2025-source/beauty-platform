import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { dayAhead } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const url = '/v1/me/notifications';
let ctx: TestContext;
let owner: SignedInUser;
let organizationId: string;
let locationId: string;
let secondId: string;
let other: Awaited<ReturnType<typeof createOrgWithLocation>>;

const list = (filter: object, user = owner) => ctx.http().get(url).set(user.auth).query(filter);
const count = (filter: object, user = owner) =>
  ctx
    .http()
    .get(url + '/unread-count')
    .set(user.auth)
    .query(filter);
const read = (body: object, user = owner) =>
  ctx
    .http()
    .post(url + '/read')
    .set(user.auth)
    .send(body);

function add(
  salonId: string,
  orgId = organizationId,
  user = owner,
  type = 'appointment.booked',
  date = dayAhead(0),
) {
  return ctx.prisma.notification.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      type,
      data: { locationId: salonId, date, time: '10:00' },
    },
  });
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId: organizationId, locationId } = await createOrgWithLocation(ctx, owner, 'First'));
  secondId = (
    await ctx
      .http()
      .post(`/v1/organizations/${organizationId}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201)
  ).body.id;
  other = await createOrgWithLocation(ctx, owner, 'Other');
  await add(locationId);
  await add(secondId);
  await add(other.locationId, other.orgId);
});

it('limits the bell, list and read-all to one organization and keeps the unfiltered feed', async () => {
  await count({}).expect(200, { unread: 3 });
  await count({ organizationId }).expect(200, { unread: 2 });
  expect((await list({ organizationId }).expect(200)).body).toMatchObject([
    { organizationId },
    { organizationId },
  ]);
  await read({ all: true, organizationId }).expect(200, { updated: 2 });
  await count({}).expect(200, { unread: 1 });
  expect((await list({ unreadOnly: true })).body).toMatchObject([{ organizationId: other.orgId }]);
  await read({ all: true }).expect(200, { updated: 1 });
});

it('applies the salon news rules before paging and only marks the news in that bell', async () => {
  await add(locationId, organizationId, owner, 'visits.unclosed');
  await add(locationId, organizationId, owner, 'summary.morning', dayAhead(-1));
  const today = await add(locationId, organizationId, owner, 'summary.morning');
  await add(secondId);
  await count({ locationId }).expect(200, { unread: 2 });
  const filter = { organizationId, locationId, limit: 1, unreadOnly: true };
  expect((await list(filter).expect(200)).body).toMatchObject([{ id: today.id }]);
  expect((await list({ ...filter, before: today.id }).expect(200)).body).toMatchObject([
    { type: 'appointment.booked', data: { locationId } },
  ]);
  await read({ all: true, locationId, organizationId }).expect(200, { updated: 2 });
  await list({ locationId, unreadOnly: true }).expect(200, []);
  await count({}).expect(200, { unread: 5 });
});

it('applies the location even to explicit ids and a filter in the read URL', async () => {
  const here = await add(locationId);
  const elsewhere = await add(secondId);
  await read({ locationId, ids: [here.id, elsewhere.id] }).expect(200, { updated: 1 });
  await read({ all: true }).query({ locationId }).expect(200, { updated: 1 });
  await count({ locationId: secondId }).expect(200, { unread: 2 });
});

it('two concurrent read-all requests update each unread row in the selected salon once', async () => {
  await add(locationId);
  const mark = () => read({ all: true, locationId }).expect(200);
  const results = await Promise.all([mark(), mark()]);
  expect(results.map((r) => r.body.updated).sort()).toEqual([0, 2]);
  await count({ locationId }).expect(200, { unread: 0 });
  await count({}).expect(200, { unread: 2 });
});

it('rejects foreign, mismatched and conflicting filters without changing anything', async () => {
  const stranger = await signUp(ctx, 'stranger@example.com');
  const foreign = await createOrgWithLocation(ctx, stranger, 'Foreign');
  for (const filter of [
    { organizationId: foreign.orgId },
    { locationId: foreign.locationId },
    { organizationId, locationId: other.locationId },
  ]) {
    await count(filter).expect(404);
    await list(filter).expect(404);
    await read({ all: true, ...filter }).expect(404);
    await read({ all: true }).query(filter).expect(404);
  }
  await read({ all: true, locationId }).query({ locationId: secondId }).expect(404);
  await count({}).expect(200, { unread: 3 });
});

it('never treats an invalid filter as an unfiltered read-all', async () => {
  await read({ all: true, locationId: '' }).expect(400);
  await read({ all: true }).query({ organizationId: 'invalid' }).expect(400);
  await count({}).expect(200, { unread: 3 });
});

it('drops a revoked salon even while the manager still belongs to the organization', async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  const member = await ctx.prisma.membership.create({
    data: {
      userId: manager.userId,
      organizationId,
      role: 'manager',
      locations: { create: [{ locationId }, { locationId: secondId }] },
    },
  });
  const old = await add(locationId, organizationId, manager);
  const current = await add(secondId, organizationId, manager);
  await count({ locationId }, manager).expect(200, { unread: 1 });
  await ctx.prisma.membershipLocation.deleteMany({
    where: { membershipId: member.id, locationId },
  });
  await count({}, manager).expect(200, { unread: 1 });
  expect((await list({ organizationId }, manager).expect(200)).body).toMatchObject([
    { id: current.id },
  ]);
  await count({ locationId }, manager).expect(404);
  await list({ locationId }, manager).expect(404);
  await read({ all: true, locationId }, manager).expect(404);
  await read({ all: true }, manager).expect(200, { updated: 1 });
  expect(
    (await ctx.prisma.notification.findUniqueOrThrow({ where: { id: old.id } })).readAt,
  ).toBeNull();
  await ctx.prisma.membership.delete({ where: { id: member.id } });
  await list({ organizationId }, manager).expect(404);
  await count({ locationId: secondId }, manager).expect(404);
  await count({}, manager).expect(200, { unread: 0 });
});

it('keeps appointment events for an active linked specialist without granting other salon alerts', async () => {
  const staff = await signUp(ctx, 'staff@example.com');
  await ctx.prisma.membership.create({
    data: { userId: staff.userId, organizationId, role: 'staff' },
  });
  const profile = await ctx.prisma.staffMember.create({
    data: { userId: staff.userId, locationId, displayName: 'Kasia' },
  });
  const visit = await add(locationId, organizationId, staff);
  await add(locationId, organizationId, staff, 'shop.low_stock');
  await count({ locationId }, staff).expect(200, { unread: 1 });
  expect((await list({}, staff).expect(200)).body).toMatchObject([{ id: visit.id }]);
  await ctx.prisma.staffMember.update({ where: { id: profile.id }, data: { active: false } });
  await count({ locationId }, staff).expect(404);
  await count({}, staff).expect(200, { unread: 0 });
  await read({ all: true }, staff).expect(200, { updated: 0 });
});
