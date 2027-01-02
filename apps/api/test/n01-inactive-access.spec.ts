import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  at,
  bookInSalon,
  dayAhead,
  deliverPush,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let memberId: string;
const feed = '/v1/me/notifications';

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  const member = await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  memberId = member.id;
});

async function setActive(active: boolean) {
  const path = `${salon.base}/staff/${salon.staffId}`;
  const { body } = await ctx.http().get(path).set(salon.owner.auth).expect(200);
  await ctx
    .http()
    .patch(path)
    .set(salon.owner.auth)
    .send({ active, version: body.version })
    .expect(200);
}

it.each([false, true])(
  'suspends reads and changes on an existing session (extra rights: %s)',
  async (granted) => {
    const { kasia, base, orgId } = salon;
    if (granted) {
      await ctx.prisma.membership.update({
        where: { id: memberId },
        data: {
          staffAccess: 'specialist_pro',
          permissionOverrides: { manageTeam: true, viewClientContacts: true },
        },
      });
    }
    const day = dayAhead(3);
    const visit = await bookInSalon(ctx, salon, at(day, 11));
    const path = `${base}/appointments/${visit.id}`;
    const get = (url: string) => ctx.http().get(url).set(kasia.auth);
    const cancel = () =>
      ctx
        .http()
        .post(path + '/cancel')
        .set(kasia.auth)
        .send({ version: visit.version, reason: 'Zmiana' });
    const { body } = await get(path).expect(200);
    const customer = `/v1/organizations/${orgId}/customers/${body.customer.id}`;
    const calendar = `${base}/calendar?from=${day}&to=${day}`;
    await get(customer).expect(200);
    await get(calendar).expect(200);

    await setActive(false);
    for (const url of [calendar, customer, path, base]) await get(url).expect(404);
    await Promise.all([cancel().expect(404), cancel().expect(404)]);
    const profile = `${base}/staff/${salon.staffId}`;
    const current = await ctx.http().get(profile).set(salon.owner.auth).expect(200);
    await ctx
      .http()
      .patch(profile)
      .set(kasia.auth)
      .send({ active: true, version: current.body.version })
      .expect(404);

    await setActive(true);
    await get(calendar).expect(200);
    expect((await get(path).expect(200)).body.customer.phone).toBe(granted ? '+48600000002' : null);
    await cancel().expect(200);
  },
);

it('limits the suspension to one organization, including its other branch and both salon lists', async () => {
  const { orgId, owner, kasia } = salon;
  const org = '/v1/organizations/' + orgId;
  const second = await ctx
    .http()
    .post(org + '/locations')
    .set(owner.auth)
    .send(LOCATION)
    .expect(201);
  const branch = org + '/locations/' + second.body.id;
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: memberId, locationId: second.body.id },
  });
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreign = await createOrgWithLocation(ctx, owner, 'Foreign');
  await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      role: 'staff',
      organizationId: other.orgId,
      locations: { create: { locationId: other.locationId } },
    },
  });
  await ctx.prisma.staffMember.create({
    data: { userId: kasia.userId, locationId: other.locationId, displayName: 'Kasia' },
  });
  const get = (url: string) => ctx.http().get(url).set(kasia.auth);
  await get(branch).expect(200);
  await setActive(false);
  await get(branch).expect(404);
  await get('/v1/organizations/' + foreign.orgId).expect(404);
  await get(`/v1/organizations/${other.orgId}/locations/${other.locationId}`).expect(200);
  expect((await get('/v1/me').expect(200)).body.organizations).toMatchObject([{ id: other.orgId }]);
  expect((await get('/v1/organizations').expect(200)).body).toMatchObject([{ id: other.orgId }]);

  await ctx
    .http()
    .delete(org + '/members/' + memberId)
    .set(owner.auth)
    .expect(204);
  await setActive(true);
  await get(org).expect(404);
  await get('/v1/organizations/' + other.orgId).expect(200);
});

it('keeps owners and managers with inactive profiles and reception without a profile working', async () => {
  const { orgId, owner, manager, locationId } = salon;
  const reception = await signUp(ctx, 'desk@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: reception.userId,
      organizationId: orgId,
      role: 'staff',
      staffAccess: 'reception',
      locations: { create: { locationId } },
    },
  });
  for (const user of [owner, manager]) {
    await ctx.prisma.staffMember.create({
      data: { userId: user.userId, locationId, displayName: 'Alex', active: false },
    });
  }
  await setActive(false);
  for (const user of [owner, manager, reception]) {
    await ctx.http().get(`/v1/organizations/${orgId}/customers`).set(user.auth).expect(200);
    await ctx.http().get(salon.base).set(user.auth).expect(200);
  }
  await setActive(true);
});

it('protects the feed, read-all, open visits and queued alerts without silencing a second salon', async () => {
  const { orgId, locationId, kasia } = salon;
  const other = await createOrgWithLocation(ctx, kasia, 'Other');
  const endpoint = 'https://fcm.googleapis.com/fcm/send/n01';
  await ctx
    .http()
    .post('/v1/me/push-subscriptions')
    .set(kasia.auth)
    .send({ endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } })
    .expect(204);
  const alert = (organizationId: string, branch: string) =>
    ctx.prisma.notification.create({
      data: {
        userId: kasia.userId,
        organizationId,
        type: 'summary.morning',
        data: { locationId: branch, staffName: 'Kasia', date: dayAhead(0), time: '08:30' },
      },
    });
  const visible = await alert(other.orgId, other.locationId);
  const hidden = await alert(orgId, locationId);
  const get = (suffix: string) =>
    ctx
      .http()
      .get(feed + suffix)
      .set(kasia.auth);
  await get('/unread-count').expect(200, { unread: 2 });
  await setActive(false);
  await get('?organizationId=' + orgId).expect(404);
  await get('?locationId=' + locationId).expect(404);
  await get('/open-visits?locationId=' + locationId).expect(404);
  await get('/unread-count').expect(200, { unread: 1 });
  expect((await get('?limit=1').expect(200)).body).toMatchObject([{ id: visible.id }]);
  await ctx
    .http()
    .post(feed + '/read')
    .set(kasia.auth)
    .send({ all: true })
    .expect(200, { updated: 1 });
  await deliverPush(ctx);
  expect(ctx.push.sent).toMatchObject([
    { endpoint, tag: expect.stringContaining(other.locationId) },
  ]);
  await setActive(true);
  expect((await get('?unreadOnly=true').expect(200)).body).toMatchObject([{ id: hidden.id }]);
  await alert(orgId, locationId);
  await deliverPush(ctx);
  expect(ctx.push.sent).toHaveLength(2);
  expect(ctx.push.sent[1]!.tag).toContain(locationId);
});

it('keeps the access of a specialist who is still on in another branch of the same organization', async () => {
  const { orgId, owner, kasia } = salon;
  const org = '/v1/organizations/' + orgId;
  const second = await ctx
    .http()
    .post(org + '/locations')
    .set(owner.auth)
    .send(LOCATION)
    .expect(201);
  const profile = await ctx.prisma.staffMember.create({
    data: { userId: kasia.userId, locationId: second.body.id, displayName: 'Kasia' },
  });
  const get = (url: string) => ctx.http().get(url).set(kasia.auth);
  const everywhere = async (status: number) => {
    await get(org).expect(status);
    await get('/v1/me/notifications?organizationId=' + orgId).expect(status);
    const { body } = await get('/v1/me').expect(200);
    expect(body.organizations).toHaveLength(status === 200 ? 1 : 0);
  };
  await setActive(false);
  await everywhere(200);
  await ctx.prisma.staffMember.update({ where: { id: profile.id }, data: { active: false } });
  await everywhere(404);
});
