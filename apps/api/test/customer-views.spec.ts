import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { CustomerViewsService } from '../src/audit-log/customer-views.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { localToday } from '../src/scheduling/time';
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
let views: CustomerViewsService;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let customerId: string;
let base: string;
let card: string;

const contact = { name: 'Jan Lis', phone: '+48600111222', email: 'jan@example.com' };
const log = (user = owner, query = {}) =>
  ctx.http().get(`${base}/audit-log/customer-views`).set(user.auth).query(query);
const open = (user = owner) => ctx.http().get(card).set(user.auth);

beforeAll(async () => {
  ctx = await createTestApp();
  views = ctx.app.get(CustomerViewsService);
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => vi.restoreAllMocks());

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Ola Lis');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Fala'));
  base = `/v1/organizations/${orgId}`;
  const created = await ctx
    .http()
    .post(`${base}/customers`)
    .set(owner.auth)
    .send(contact)
    .expect(201);
  customerId = created.body.id;
  card = `${base}/customers/${customerId}`;
});

async function visit(userId: string) {
  const price = { durationMinutes: 30, priceGrosze: 6000 };
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Broda', ...price },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId, userId, displayName: 'Ada' },
  });
  const startAt = new Date(Date.now() - 3_600_000);
  const endAt = new Date(startAt.getTime() + 1_800_000);
  await ctx.prisma.appointment.create({
    data: {
      locationId,
      customerId,
      staffId: staff.id,
      serviceId: service.id,
      status: 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      bufferMinutes: 0,
      ...price,
    },
  });
  return localToday(startAt.getTime(), 'Europe/Warsaw');
}

it('records successful GETs only, never creating, editing, listing, HEAD or the calendar', async () => {
  const record = vi.spyOn(views, 'record');
  const day = await visit(owner.userId);
  await ctx.http().get(`${base}/customers`).set(owner.auth).expect(200);
  await ctx
    .http()
    .get(`${base}/locations/${locationId}/calendar`)
    .query({ from: day, to: day })
    .set(owner.auth)
    .expect(200);
  await ctx.http().patch(card).set(owner.auth).send({ version: 1, note: 'Krótko' }).expect(200);
  await ctx.http().head(card).set(owner.auth).expect(200);
  expect(record).not.toHaveBeenCalled();
  expect(await ctx.prisma.customerView.count()).toBe(0);
  await open().expect(200);
  expect(record).toHaveBeenCalledOnce();
  await views.flush();
  const row = await ctx.prisma.customerView.findFirstOrThrow();
  const { body } = await log().expect(200);
  registeredResponseSchema('CustomerViews').parse(body);
  expect(body).toEqual({
    items: [
      {
        id: row.id,
        at: row.viewedAt.toISOString(),
        actor: { id: owner.userId, name: 'Ola Lis' },
        customer: { id: customerId, name: contact.name },
      },
    ],
    next: null,
  });
});

it('counts parallel opens once and keeps the first timestamp for a rolling ten minutes', async () => {
  const record = vi.spyOn(views, 'record');
  await Promise.all(Array.from({ length: 5 }, () => open().expect(200)));
  expect(record).toHaveBeenCalledTimes(5);
  await views.flush();
  expect(await ctx.prisma.customerView.count()).toBe(1);
  const viewedAt = new Date(Date.now() - 9 * 60_000);
  await ctx.prisma.customerView.updateMany({ data: { viewedAt } });
  await views.record(orgId, owner.userId, customerId);
  expect(await ctx.prisma.customerView.findMany()).toMatchObject([{ viewedAt }]);
  await ctx.prisma.customerView.updateMany({ data: { viewedAt: new Date(Date.now() - 600_000) } });
  await views.record(orgId, owner.userId, customerId);
  expect(await ctx.prisma.customerView.count()).toBe(2);
});

it('limits reading to the owner even with extra rights, retaining the removed viewer', async () => {
  const user = await signUp(ctx, 'ada@example.com', 'Ada Kot');
  const member = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
  await visit(user.userId);
  const record = vi.spyOn(views, 'record');
  for (const data of [
    { staffAccess: 'specialist' },
    {
      staffAccess: 'specialist_pro',
      permissionOverrides: { viewClientHistory: true, viewClientContacts: true, viewReports: true },
    },
    { staffAccess: 'reception' },
    { role: 'manager' },
  ] as const) {
    await ctx.prisma.membership.update({ where: { id: member.id }, data });
    await open(user).expect(200);
    await log(user).expect(403);
  }
  await open().expect(200);
  await views.flush();
  await ctx.http().delete(`${base}/members/${member.id}`).set(owner.auth).expect(204);
  await log(user).expect(404);
  await open(user).expect(404);
  expect(record).toHaveBeenCalledTimes(5);
  const { body } = await log().expect(200);
  expect(body.items).toHaveLength(2);
  expect(body.items).toContainEqual(
    expect.objectContaining({ actor: { id: user.userId, name: 'Ada Kot' } }),
  );
});

it('ignores denied reads in another branch and isolates organizations and cursors', async () => {
  const record = vi.spyOn(views, 'record');
  await visit(owner.userId);
  const branch = await ctx
    .http()
    .post(`${base}/locations`)
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Fala 2' })
    .expect(201);
  const user = await signUp(ctx, 'other@example.com');
  const foreign = await createOrgWithLocation(ctx, user, 'Lato');
  await log(user).expect(404);
  await open(user).expect(404);
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: foreign.orgId, ...contact },
  });
  await ctx.http().get(`${base}/customers/${customer.id}`).set(owner.auth).expect(404);
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'manager',
      locations: { create: [{ locationId: branch.body.id }] },
    },
  });
  await open(user).expect(404);
  await log(user).expect(403);
  expect(record).not.toHaveBeenCalled();
  await views.record(foreign.orgId, user.userId, customer.id);
  const foreignRow = await ctx.prisma.customerView.findFirstOrThrow();
  await log(owner, { before: foreignRow.id }).expect(404);
  expect((await log().expect(200)).body.items).toEqual([]);
});

it('unlinks erased cards, including delayed writes, and keeps only actor and time', async () => {
  await views.record(orgId, owner.userId, customerId);
  const event = await ctx.prisma.customerView.findFirstOrThrow();
  await ctx.http().post(`${card}/anonymize`).set(owner.auth).send({ version: 1 }).expect(200);
  await views.record(orgId, owner.userId, customerId);
  await open().expect(200);
  expect(await ctx.prisma.customerView.findMany()).toEqual([{ ...event, customerId: null }]);
  expect((await log().expect(200)).body.items).toEqual([
    {
      id: event.id,
      at: event.viewedAt.toISOString(),
      actor: { id: owner.userId, name: 'Ola Lis' },
      customer: null,
    },
  ]);
});

it('pages different cards at the same instant and anonymizes hard deletes', async () => {
  const other = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Ewa', phone: '+48600111223' },
  });
  await views.record(orgId, owner.userId, customerId);
  await views.record(orgId, owner.userId, other.id);
  await ctx.prisma.customerView.updateMany({ data: { viewedAt: new Date() } });
  const first = await log(owner, { limit: 1 }).expect(200);
  expect(first.body.next).toBe(first.body.items[0].id);
  const second = await log(owner, { limit: 1, before: first.body.next }).expect(200);
  expect(second.body.next).toBeNull();
  expect([first.body.items[0].customer.id, second.body.items[0].customer.id].sort()).toEqual(
    [customerId, other.id].sort(),
  );
  await ctx.prisma.customer.delete({ where: { id: other.id } });
  expect(await ctx.prisma.customerView.count({ where: { customerId: null } })).toBe(1);
});

it('hides expired entries and cursors before the job removes only entries aged 90 days or more', async () => {
  const day = 86_400_000;
  const data = { organizationId: orgId, actorUserId: owner.userId, customerId };
  const old = await ctx.prisma.customerView.create({
    data: { ...data, viewedAt: new Date(Date.now() - 90 * day) },
  });
  const kept = await ctx.prisma.customerView.create({
    data: { ...data, viewedAt: new Date(Date.now() - 89 * day) },
  });
  await log(owner, { before: old.id }).expect(404);
  expect((await log().expect(200)).body.items).toMatchObject([{ id: kept.id }]);
  expect(await views.purge()).toBe(1);
  expect(await views.purge()).toBe(0);
  expect(await ctx.prisma.customerView.findMany()).toEqual([kept]);
});

it('returns the card without waiting for a concurrent erasure and never relinks it', async () => {
  const record = vi.spyOn(views, 'record');
  await ctx.prisma.$transaction(async (tx) => {
    // Same lock as the erasure endpoint. The card still reads the committed version.
    await tx.$executeRaw`SELECT id FROM customer WHERE id = ${customerId}::uuid FOR UPDATE`;
    await tx.customer.update({ where: { id: customerId }, data: { anonymizedAt: new Date() } });
    const res = await open().expect(200);
    expect(res.body.id).toBe(customerId);
    expect(record).toHaveBeenCalledOnce();
  });
  await views.flush();
  expect(await ctx.prisma.customerView.count()).toBe(0);
});

it('contains a failed log write without failing the card request', async () => {
  const execute = vi
    .spyOn(ctx.prisma, '$executeRaw')
    .mockRejectedValueOnce(new Error('Unavailable'));
  const record = vi.spyOn(views, 'record');
  const res = await open().expect(200);
  expect(res.body.id).toBe(customerId);
  expect(execute).toHaveBeenCalledOnce();
  await expect(record.mock.results[0]!.value).resolves.toBeUndefined();
  expect(await ctx.prisma.customerView.count()).toBe(0);
});
