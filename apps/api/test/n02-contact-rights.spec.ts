import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { at, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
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
let salon: Salon;
let clients: string;
const original = { name: 'Ewa Testowa', phone: '+48600700800', email: 'ewa@example.com' };
const entered = { name: 'Ola', phone: '+48600900900', email: 'EWA@example.com' };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  clients = salon.base + '/cancellation-guard/clients';
  await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
    data: {
      staffAccess: 'specialist_pro',
      permissionOverrides: { manageSettings: true },
      locations: { create: { locationId: salon.locationId } },
    },
  });
});

const contacts = () =>
  ctx.prisma.membership.updateMany({
    where: { userId: salon.kasia.userId },
    data: { permissionOverrides: { manageSettings: true, viewClientContacts: true } },
  });
const book = (actor: SignedInUser, hour: number, customer = entered, staffId = salon.staffId) =>
  ctx
    .http()
    .post(salon.base + '/appointments')
    .set(actor.auth)
    .send({
      serviceId: salon.serviceId,
      staffId,
      start: at(dayAhead(3), hour),
      customer,
    });
const list = (actor: SignedInUser) => ctx.http().get(clients).set(actor.auth);

it('redacts both automatic and personal marks without removing the settings permission', async () => {
  const { body: first } = await book(salon.owner, 9, original).expect(201);
  const { body: second } = await book(salon.owner, 10, {
    ...entered,
    email: 'ola@example.com',
  }).expect(201);
  const startAt = new Date(Date.now() - 86400000);
  const endAt = new Date(startAt.getTime() + 30 * 60000);
  await ctx.prisma.appointment.update({
    where: { id: first.id },
    data: { status: 'no_show', startAt, endAt, blockedUntil: endAt },
  });
  await ctx
    .http()
    .put(salon.base + '/cancellation-guard')
    .set(salon.owner.auth)
    .send({
      version: 0,
      enabled: true,
      maxChanges: null,
      windowHours: 24,
      lateCancelMinutes: null,
      maxNoShows: 1,
      action: 'approval',
    })
    .expect(200);
  const url = clients + '/' + second.customer.id;
  const rule = await ctx
    .http()
    .put(url + '/rule')
    .set(salon.kasia.auth)
    .send({ rule: 'prepay' })
    .expect(200);
  const { body } = await list(salon.kasia).expect(200);
  expect(body.items).toMatchObject([
    { customerId: first.customer.id, rule: 'salon', phone: null, email: null },
    { customerId: second.customer.id, rule: 'prepay', phone: null, email: null },
  ]);
  registeredResponseSchema('GuardedClients').parse(body);
  const detail = await ctx.http().get(url).set(salon.kasia.auth).expect(200);
  const release = await ctx
    .http()
    .post(url + '/release')
    .set(salon.kasia.auth)
    .send({})
    .expect(200);
  for (const response of [rule, detail, release]) {
    expect(response.body).toMatchObject({ rule: 'prepay', customerId: second.customer.id });
    expect(response.text).not.toContain(second.customer.phone);
    expect(response.text).not.toContain(second.customer.email);
  }
  await contacts();
  for (const actor of [salon.owner, salon.manager, salon.kasia]) {
    expect((await list(actor).expect(200)).body.items).toMatchObject([
      original,
      { phone: entered.phone, email: 'ola@example.com' },
    ]);
  }
});

it('does not match even a visible card by email without contact permission', async () => {
  const { body } = await book(salon.owner, 9, original).expect(201);
  const retry = () => book(salon.kasia, 10).set('Idempotency-Key', 'n02-retry-booking').expect(201);
  const known = await retry();
  expect((await retry()).body).toEqual(known.body);
  expect(await ctx.prisma.appointment.count()).toBe(2);
  const fresh = await book(salon.kasia, 11, { ...entered, email: 'new@example.com' }).expect(201);
  for (const result of [known, fresh]) {
    expect(result.body.customer).toMatchObject({ name: entered.name, phone: null, email: null });
    expect(result.text).not.toContain(body.customer.id);
  }
});

it('keeps a colleague’s card private even with contacts and calendar access', async () => {
  await contacts();
  const { body } = await book(salon.owner, 9, original, salon.otherStaffId).expect(201);
  const id = body.customer.id;
  await ctx
    .http()
    .put(clients + '/' + id + '/rule')
    .set(salon.owner.auth)
    .send({ rule: 'approval' })
    .expect(200);
  expect((await list(salon.kasia).expect(200)).body.items).toEqual([]);
  await ctx
    .http()
    .get(clients + '/' + id)
    .set(salon.kasia.auth)
    .expect(404);
  await ctx
    .http()
    .put(clients + '/' + id + '/rule')
    .set(salon.kasia.auth)
    .send({ rule: 'trusted' })
    .expect(404);
  await ctx
    .http()
    .post(clients + '/' + id + '/release')
    .set(salon.kasia.auth)
    .send({})
    .expect(404);
  const [known, fresh] = await Promise.all([
    book(salon.kasia, 10).expect(201),
    book(salon.kasia, 11, { ...entered, email: 'new@example.com' }).expect(201),
  ]);
  // A new client keeps the address: the confirmation has to reach them.
  expect(fresh.body.customer.email).toBe('new@example.com');
  expect(known.body.customer.email).toBeNull();
  for (const result of [known, fresh]) {
    expect(result.body.customer).toMatchObject({ name: entered.name, phone: entered.phone });
    expect(result.text).not.toContain(id);
  }
  expect(await ctx.prisma.appointment.count({ where: { customerId: id } })).toBe(1);
  await ctx
    .http()
    .get('/v1/organizations/' + salon.orgId + '/customers/' + id)
    .set(salon.kasia.auth)
    .expect(404);
});

it('reuses a visible card without editing it for a specialist with contacts, manager and reception', async () => {
  const { body } = await book(salon.owner, 9, original).expect(201);
  await contacts();
  const reception = await signUp(ctx, 'desk@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: reception.userId,
      organizationId: salon.orgId,
      role: 'staff',
      staffAccess: 'reception',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  await list(reception).expect(403);
  for (const [index, actor] of [salon.kasia, salon.manager, reception].entries()) {
    expect((await book(actor, 10 + index).expect(201)).body.customer).toEqual(body.customer);
  }
  expect(await ctx.prisma.customer.count()).toBe(1);
});

it('does not link a waiting client to an inaccessible card by email', async () => {
  const { body } = await book(salon.owner, 9, original, salon.otherStaffId).expect(201);
  const { locationId, serviceId, staffId } = salon;
  const entry = await ctx.prisma.waitlistEntry.create({
    data: {
      locationId,
      serviceId,
      staffId,
      date: new Date(dayAhead(3)),
      tokenHash: 'n02-waiting',
      name: entered.name,
      phone: entered.phone,
      email: original.email,
    },
  });
  const result = await ctx
    .http()
    .post(salon.base + '/appointments')
    .set(salon.kasia.auth)
    .send({ staffId, serviceId, start: at(dayAhead(3), 12), waitlistEntryId: entry.id })
    .expect(201);
  expect(result.body.customer).toMatchObject({ name: entered.name, phone: null, email: null });
  expect(result.text).not.toContain(body.customer.id);
  expect(await ctx.prisma.appointment.count({ where: { customerId: body.customer.id } })).toBe(1);
});

it('does not use a card from another branch even for a manager', async () => {
  const { body: branch } = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(salon.owner.auth)
    .send(LOCATION)
    .expect(201);
  const base = '/v1/organizations/' + salon.orgId + '/locations/' + branch.id;
  const { body: service } = await ctx
    .http()
    .post(base + '/services')
    .set(salon.owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  const { body: staff } = await ctx
    .http()
    .post(base + '/staff')
    .set(salon.owner.auth)
    .send({ displayName: 'Jan', serviceIds: [service.id] })
    .expect(201);
  const { body: visit } = await ctx
    .http()
    .post(base + '/appointments')
    .set(salon.owner.auth)
    .send({
      staffId: staff.id,
      serviceId: service.id,
      allowOutsideHours: true,
      start: at(dayAhead(3), 9),
      customer: original,
    })
    .expect(201);
  await ctx
    .http()
    .get(base + '/cancellation-guard/clients')
    .set(salon.manager.auth)
    .expect(404);
  const other = await book(salon.manager, 11).expect(201);
  expect(other.body.customer).toMatchObject({ name: entered.name, email: null });
  expect(other.text).not.toContain(visit.customer.id);
  expect(await ctx.prisma.appointment.count({ where: { customerId: visit.customer.id } })).toBe(1);
});

it('keeps organizations separate and rejects removed staff', async () => {
  const outsider = await signUp(ctx, 'outside@example.com');
  const foreign = await createOrgWithLocation(ctx, outsider, 'Salon');
  const foreignCard = await ctx.prisma.customer.create({
    data: { organizationId: foreign.orgId, ...original },
  });
  const { body } = await book(salon.owner, 9).expect(201);
  expect(body.customer).toMatchObject({ name: entered.name, email: original.email });
  expect(body.customer.id).not.toBe(foreignCard.id);
  await ctx.prisma.membership.deleteMany({ where: { userId: salon.kasia.userId } });
  for (const actor of [outsider, salon.kasia]) {
    await list(actor).expect(404);
    await book(actor, 12).expect(404);
  }
});
