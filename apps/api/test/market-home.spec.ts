import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { hashToken } from '../src/common/crypto';
import { marketHomeSchema } from '../src/shop/market-home.schemas';
import { createTestApp, LOCATION, resetState, signUp, type TestContext } from './helpers';
import { clientLogin, createOffer, openSalon, type Auth, type Salon } from './market-fixture';

const path = '/v1/public/shop/home';
const email = 'visitor@example.com';
let ctx: TestContext;
let salon: Salon;
let client: Auth;
let product: Awaited<ReturnType<typeof createOffer>>;
let customerId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await openSalon(ctx, await signUp(ctx, 'owner@example.com'), 'North');
  product = await createOffer(ctx, salon, 'Comb', 2499);
  client = await clientLogin(ctx, email);
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: salon.orgId, name: 'Ewa', email, phone: '+48600700800' },
  });
  customerId = customer.id;
});

async function visit(days: number, at = salon, customer = customerId) {
  const { staffId, locationId } = at;
  const service = await ctx.prisma.service.findFirstOrThrow({ where: { locationId } });
  const startAt = new Date(Date.now() + days * 86400000);
  const endAt = new Date(+startAt + 1800000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId: service.id,
      customerId: customer,
      status: days > 0 ? 'confirmed' : 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 9000,
      durationMinutes: 30,
      bufferMinutes: 0,
    },
  });
}

async function share() {
  const last = await visit(-1);
  await ctx.prisma.staffMember.update({
    where: { id: salon.staffId },
    data: { userId: salon.owner.userId },
  });
  await ctx
    .http()
    .post(
      `/v1/organizations/${salon.orgId}/locations/${salon.locationId}/appointments/${last.id}/picks`,
    )
    .set(salon.owner.auth)
    .send({ marketOfferIds: [product.marketOfferId] })
    .expect(201);
  return last;
}
async function read(auth: Auth, query: object = {}) {
  const { body } = await ctx.http().get(path).set(auth).query(query).expect(200);
  return marketHomeSchema.parse(body);
}

it('returns only the current buyer’s four sections and never passes personal data to another session', async () => {
  const past = await share();
  const next = await visit(2);
  await ctx.prisma.productSale.create({
    data: {
      appointmentId: past.id,
      locationId: salon.locationId,
      productId: product.id,
      name: 'Old comb',
      quantity: 1,
      unitPriceGrosze: 1200,
    },
  });
  const query = { city: 'warszawa' };
  const home = await read(client, query);
  const line = { productId: product.id, marketOfferId: product.marketOfferId, priceGrosze: 2499 };
  expect(home).toMatchObject({
    nextVisit: { appointmentId: next.id, items: [line] },
    masterPicks: { appointmentId: past.id, staff: 'Kasia', items: [line] },
    buyAgain: [line],
    nearby: [{ ...line, distanceKm: null }],
  });
  const other = await clientLogin(ctx, 'other@example.com');
  expect(await read(other, query)).toEqual({ nearby: home.nearby });
  await ctx.http().get(path).set(other).query({ email }).expect(400);
  await ctx.prisma.clientSession.updateMany({
    where: { tokenHash: hashToken(client.Authorization.slice(7)) },
    data: { expiresAt: new Date(0) },
  });
  expect(await read(client, query)).toEqual({ nearby: home.nearby });
  expect((await ctx.http().get(path).expect(200)).body).toEqual({});
});

it('skips an earlier sold-out salon and stops showing an unpublished offer', async () => {
  const second = await openSalon(ctx, await signUp(ctx, 'second@example.com'), 'South');
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: second.orgId, name: 'Ewa', email, phone: '+48600700800' },
  });
  const brush = await createOffer(ctx, second, 'Brush', 3500);
  const earlier = await visit(1);
  const later = await visit(3, second, customer.id);
  expect((await read(client)).nextVisit?.appointmentId).toBe(earlier.id);
  await ctx.prisma.product.update({ where: { id: product.id }, data: { stockQuantity: 0 } });
  expect((await read(client)).nextVisit?.appointmentId).toBe(later.id);
  await ctx.prisma.product.update({ where: { id: brush.id }, data: { inMarketplace: false } });
  expect(await read(client)).toEqual({});
});

it('never transfers a specialist selection when the contact on the salon card changes', async () => {
  await share();
  expect((await read(client)).masterPicks).toBeDefined();
  const other = 'new@example.com';
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { email: other } });
  expect(await read(client)).toEqual({});
  expect(await read(await clientLogin(ctx, other))).toEqual({});
});

it('includes delivered orders once and excludes open, cancelled and other accounts’ orders', async () => {
  const person = await ctx.prisma.person.findUniqueOrThrow({ where: { email } });
  const another = 'other@example.com';
  await clientLogin(ctx, another);
  const other = await ctx.prisma.person.findUniqueOrThrow({ where: { email: another } });
  const brush = await createOffer(ctx, salon, 'Brush', 4000);
  for (const [status, personId, productId] of [
    ['delivered', person.id, product.id],
    ['delivered', person.id, product.id],
    ['new', person.id, brush.id],
    ['cancelled', person.id, brush.id],
    ['delivered', other.id, brush.id],
  ] as const) {
    await ctx.prisma.shopOrder.create({
      data: {
        status,
        personId,
        locationId: salon.locationId,
        name: 'Ewa',
        email,
        locale: 'pl',
        currency: 'PLN',
        tokenHash: hashToken(randomUUID()),
        shippingGrosze: 0,
        totalGrosze: 1000,
        pickupAt: new Date(),
        deliveredAt: status === 'delivered' ? new Date() : null,
        items: { create: { productId, quantity: 1, name: 'Old name', unitPriceGrosze: 1000 } },
      },
    });
  }
  expect((await read(client)).buyAgain).toMatchObject([
    { productId: product.id, priceGrosze: 2499 },
  ]);
});

it('never accepts salon roles, another branch, another company or removed membership as a client login', async () => {
  await visit(1);
  expect((await read(client)).nextVisit).toBeDefined();
  const owner = salon.owner;
  const branch = await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations`)
    .set(owner.auth)
    .send({ ...LOCATION, name: 'West' })
    .expect(201);
  const other = await signUp(ctx, 'other-owner@example.com');
  await openSalon(ctx, other, 'South');
  expect(await read(other.auth)).toEqual({});
  expect(await read(owner.auth)).toEqual({});
  for (const [name, role, staffAccess] of [
    ['manager', 'manager', 'specialist'],
    ['desk', 'staff', 'reception'],
    ['shop', 'staff', 'specialist_pro'],
    ['basic', 'staff', 'specialist'],
    ['branch', 'manager', 'specialist'],
  ] as const) {
    const user = await signUp(ctx, name + '@example.com');
    const member = await ctx.prisma.membership.create({
      data: {
        organizationId: salon.orgId,
        userId: user.userId,
        role,
        staffAccess,
        permissionOverrides: name === 'shop' ? { manageShop: true } : {},
        locations: {
          create: { locationId: name === 'branch' ? branch.body.id : salon.locationId },
        },
      },
    });
    expect(await read(user.auth)).toEqual({});
    if (name === 'shop') {
      await ctx.prisma.membership.delete({ where: { id: member.id } });
      expect(await read(user.auth)).toEqual({});
    }
  }
});
