import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const salons = '/v1/admin/salons';
const system = '/v1/admin/system';
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
let ctx: TestContext;
let admin: SignedInUser;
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
  admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Amber'));
});

const get = (path: string) => ctx.http().get(path).set(admin.auth);

async function branch() {
  const { body } = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/locations`)
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Birch', city: 'Poznań' })
    .expect(201);
  return body.id as string;
}

it('keeps the panel hidden for managers, reception, specialists, other branches and former members', async () => {
  const user = await signUp(ctx, 'member@example.com');
  const membership = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'manager',
      locations: { create: { locationId } },
    },
  });
  const where = { id: membership.id };
  const denied = async () => {
    for (const path of [salons, salons + '/' + locationId, system]) {
      await ctx.http().get(path).set(user.auth).expect(404);
    }
  };
  await denied();
  for (const staffAccess of ['reception', 'specialist_pro', 'specialist'] as const) {
    await ctx.prisma.membership.update({
      where,
      data: {
        role: 'staff',
        staffAccess,
        permissionOverrides: {
          viewReports: staffAccess === 'specialist_pro',
          viewClientContacts: staffAccess === 'specialist_pro',
        },
      },
    });
    await denied();
  }
  await ctx.prisma.membershipLocation.update({
    where: { membershipId_locationId: { membershipId: membership.id, locationId } },
    data: { locationId: await branch() },
  });
  await denied();
  await ctx.prisma.membership.delete({ where });
  await denied();
});

it('searches literal names, cities and normalized NIP, filters before paging and validates input', async () => {
  const second = await branch();
  await ctx.prisma.organization.update({ where: { id: orgId }, data: { nip: '1234567890' } });
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { onlineBookingEnabled: true },
  });
  await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.com'), 'Cedar');
  const ids = async (query: Record<string, string | number>) => {
    const { body } = await get(salons).query(query).expect(200);
    return body.items.map((row: { id: string }) => row.id);
  };
  expect(await ids({ search: '  mBeR ' })).toEqual([locationId]);
  expect(await ids({ search: 'POZNA' })).toEqual([second]);
  expect(await ids({ search: '123-456 78-90' })).toEqual([locationId, second]);
  expect(await ids({ search: '%' })).toEqual([]);
  expect(await ids({ filter: 'new' })).toEqual([locationId]);
  expect(await ids({ filter: 'call', limit: 1 })).toEqual([second]);
  const page = await get(salons).query({ limit: 1, offset: 1 }).expect(200);
  expect(page.body).toMatchObject({
    items: [{ id: second, status: 'booking_off', callReasons: ['booking_off'] }],
    hasMore: true,
  });
  for (const query of [
    { limit: 101 },
    { offset: -1 },
    { filter: 'unknown' },
    { search: 'a'.repeat(121) },
  ]) {
    await get(salons).query(query).expect(400);
  }
  await get(salons + '/invalid').expect(400);
  await get(salons + '/' + randomUUID()).expect(404);
});

it('returns only salon fields, four weekly counts and all applicable call reasons', async () => {
  const db = ctx.prisma;
  const registeredAt = daysAgo(60);
  const lastLoginAt = daysAgo(10);
  await db.location.update({
    where: { id: locationId },
    data: { createdAt: registeredAt, shippingNote: 'Internal note' },
  });
  await db.session.updateMany({
    where: { userId: owner.userId },
    data: { createdAt: lastLoginAt },
  });
  const { id: customerId } = await db.customer.create({
    data: {
      organizationId: orgId,
      name: 'Private customer',
      phone: '+48000000001',
      note: 'Private note',
    },
  });
  const { id: staffId } = await db.staffMember.create({
    data: { locationId, displayName: 'Example' },
  });
  const service = { locationId, durationMinutes: 30, priceGrosze: 2000, bufferMinutes: 0 };
  const { id: serviceId } = await db.service.create({ data: { ...service, name: 'Service' } });
  function visit(
    days: number,
    status: 'completed' | 'cancelled' | 'no_show' | 'confirmed' = 'completed',
    source: 'online' | 'manual' = 'online',
  ) {
    const startAt = daysAgo(days);
    const endAt = new Date(startAt.getTime() + 1_800_000);
    return {
      ...service,
      staffId,
      serviceId,
      customerId,
      startAt,
      endAt,
      blockedUntil: endAt,
      status,
      source,
      note: 'Hidden salon note',
      wishNote: 'Hidden wish',
    };
  }
  const first = visit(35);
  await db.appointment.createMany({
    data: [
      visit(45, 'completed', 'manual'),
      visit(40, 'cancelled'),
      first,
      visit(26),
      visit(24, 'completed', 'manual'),
      visit(16),
      visit(11),
      visit(3),
      visit(2, 'no_show'),
      visit(1, 'cancelled'),
      visit(-2, 'confirmed'),
    ],
  });
  const expected = {
    id: locationId,
    name: 'Amber Centrum',
    city: LOCATION.city,
    nip: null,
    registeredAt: registeredAt.toISOString(),
    firstOnlineVisitAt: first.startAt.toISOString(),
    lastLoginAt: lastLoginAt.toISOString(),
    weeklyVisits: [2, 1, 1, 1],
    visits28d: 5,
    status: 'booking_off',
    onlineBookingEnabled: false,
    callReasons: ['visits_halved', 'no_login_10d', 'booking_off'],
  };
  await get(salons + '/' + locationId).expect(200, expected);
  await get(salons).expect(200, { items: [expected], hasMore: false });
  await get(salons)
    .query({ search: 'Private customer' })
    .expect(200, { items: [], hasMore: false });
  await db.appointment.create({ data: visit(4) });
  await db.location.update({ where: { id: locationId }, data: { onlineBookingEnabled: true } });
  const card = await get(salons + '/' + locationId).expect(200);
  expect(card.body).toMatchObject({
    status: 'active',
    weeklyVisits: [2, 1, 1, 2],
    callReasons: ['no_login_10d'],
  });
});

it('uses sign-ins, not refreshes, and scopes inactivity to current members of the branch', async () => {
  const other = await branch();
  const member = await signUp(ctx, 'team@example.com');
  const db = ctx.prisma;
  await db.location.updateMany({ data: { onlineBookingEnabled: true, createdAt: daysAgo(15) } });
  await db.session.updateMany({
    where: { userId: owner.userId },
    data: { createdAt: daysAgo(11) },
  });
  const { id } = await db.membership.create({
    data: {
      userId: member.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: { locationId: other } },
    },
  });
  const calls = async () => (await get(salons).query({ filter: 'call' }).expect(200)).body.items;
  expect(await calls()).toMatchObject([{ id: locationId, callReasons: ['no_login_10d'] }]);
  await db.membership.delete({ where: { id } });
  expect(await calls()).toMatchObject([{ id: locationId }, { id: other }]);
  await db.session.deleteMany({ where: { userId: owner.userId } });
  await db.location.update({ where: { id: other }, data: { createdAt: daysAgo(9) } });
  expect(await calls()).toMatchObject([{ id: locationId, lastLoginAt: null }]);
  const card = await get(salons + '/' + other).expect(200);
  expect(card.body).toMatchObject({
    firstOnlineVisitAt: null,
    weeklyVisits: [0, 0, 0, 0],
    callReasons: [],
    status: 'new',
  });
});

it('reports database, aggregate mail health and only a recorded successful backup time', async () => {
  const db = ctx.prisma;
  await db.backupStatus.deleteMany();
  const empty = await get(system).expect(200);
  expect(empty.body).toMatchObject({
    database: 'up',
    emails: { status: 'ok' },
    lastBackupAt: null,
  });
  const completedAt = daysAgo(1);
  await db.backupStatus.create({ data: { completedAt } });
  await db.notificationOutbox.create({
    data: {
      status: 'failed',
      type: 'client_confirmation',
      payload: { email: 'private@example.com' },
      lastError: 'Hidden note',
      dedupeKey: 'example',
    },
  });
  const result = await get(system).expect(200);
  expect(result.body).toEqual({
    database: 'up',
    lastBackupAt: completedAt.toISOString(),
    emails: {
      status: 'warning',
      problems: ['failed'],
      pending: 0,
      due: 0,
      oldestDueSeconds: 0,
      failed: 1,
      sentLast24h: 0,
    },
  });
  await db.backupStatus.deleteMany();
});

it('does not report healthy mail or expose database errors if the probe fails after authorization', async () => {
  const probe = vi.spyOn(ctx.prisma, '$queryRaw').mockRejectedValueOnce(new Error('Private error'));
  try {
    await get(system).expect(200, { database: 'down', emails: null, lastBackupAt: null });
  } finally {
    probe.mockRestore();
  }
});

it('opens the salons and the system page only after the second step', async () => {
  await ctx.prisma.panelSession.deleteMany();
  for (const path of [salons, salons + '/' + locationId, system]) {
    expect((await get(path).expect(403)).body.error.code).toBe('PANEL_LOCKED');
  }
});
