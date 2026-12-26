import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { MASTER_PICKS } from '../src/shop/master-picks';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { verifiedSeller } from './seller-fixture';

const email = 'visitor@example.com';
let ctx: TestContext;
let owner: SignedInUser;
let client: { Authorization: string };
let visitId: string;
let customerId: string;
let staffId: string;
let sellerId: string;
let base: string;
let slug: string;
let pickupAt: string;
let product: { id: string; marketOfferId: string; catalogProductId: string | null };

async function login(email: string) {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: 'Bearer ' + res.body.token };
}
async function offer(path: string, catalogProductId: string, priceGrosze: number) {
  const { body } = await ctx
    .http()
    .post(path + '/products')
    .set(owner.auth)
    .send({
      name: 'Comb',
      catalogProductId,
      priceGrosze,
      stockQuantity: 5,
      inSalonShop: true,
      inMarketplace: true,
    })
    .expect(201);
  return ctx.prisma.product.findUniqueOrThrow({ where: { id: body.id } });
}
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'master@example.com');
  const salon = await createOrgWithLocation(ctx, owner, 'Barber');
  const { locationId, orgId } = salon;
  slug = salon.slug;
  base = '/v1/organizations/' + orgId + '/locations/' + locationId;
  const db = ctx.prisma;
  await db.location.update({
    where: { id: locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true, shopFulfillment: ['pickup_at_salon'] },
  });
  sellerId = (await verifiedSeller(ctx, locationId, owner.userId)).id;
  const card = await db.catalogProduct.create({ data: { name: 'Comb', category: 'tools' } });
  product = await offer(base, card.id, 3500);
  const service = await db.service.create({
    data: { locationId, name: 'Cut', priceGrosze: 9000, durationMinutes: 30 },
  });
  staffId = (
    await db.staffMember.create({
      data: {
        locationId,
        userId: owner.userId,
        displayName: 'Kasia',
        services: { create: { serviceId: service.id } },
        workingHours: {
          create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            startMinute: 540,
            endMinute: 960,
          })),
        },
      },
    })
  ).id;
  customerId = (
    await db.customer.create({
      data: { organizationId: orgId, name: 'Ewa', email, phone: '+48600700800' },
    })
  ).id;
  const endAt = new Date(Date.now() - 86400000);
  visitId = (
    await db.appointment.create({
      data: {
        locationId,
        staffId,
        serviceId: service.id,
        customerId,
        status: 'completed',
        source: 'manual',
        startAt: new Date(+endAt - 1800000),
        endAt,
        blockedUntil: endAt,
        bufferMinutes: 0,
        priceGrosze: 9000,
        durationMinutes: 30,
      },
    })
  ).id;
  client = await login(email);
  const times = await ctx
    .http()
    .get('/v1/public/locations/' + slug + '/shop/pickups')
    .expect(200);
  pickupAt = times.body.days[0].slots[0].pickupAt;
  ctx.mail.clear();
});
const path = () => base + '/appointments/' + visitId + '/picks';
const share = (marketOfferIds = [product.marketOfferId]) =>
  ctx.http().post(path()).set(owner.auth).send({ marketOfferIds });
const mine = () => '/v1/client/appointments/' + visitId + '/products/picks';
const read = async () => (await ctx.http().get(mine()).set(client).expect(200)).body.selection;
const consent = (granted: boolean) =>
  ctx.prisma.consentRecord.create({
    data: { type: 'marketing', customerId, version: '1', granted },
  });
const buy = (
  recommendationId: string,
  productId = product.marketOfferId,
  auth = client,
  extra = {},
) =>
  ctx
    .http()
    .post('/v1/client/locations/' + slug + '/shop/pickups')
    .set(auth)
    .send({
      locale: 'pl',
      pickupAt,
      items: [{ productId, recommendationId, quantity: 1, ...extra }],
    });

it('shares once, links to the signed-in visit, and attributes the pickup line to its real seller', async () => {
  await consent(true);
  const options = await ctx.http().get(path()).set(owner.auth).expect(200);
  expect(options.body.items).toMatchObject([{ marketOfferId: product.marketOfferId }]);
  await Promise.all([share().expect(201), share().expect(201)]);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: MASTER_PICKS } })).toBe(1);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.lastTo(email)?.text).toContain('/pl/c/' + visitId);
  expect(ctx.mail.lastTo(email)?.text).toContain('/pl/u/');
  const selection = await read();
  expect(selection).toMatchObject({
    staff: 'Kasia',
    country: 'PL',
    currency: 'PLN',
    items: [{ seller: 'Barber Centrum', marketOfferId: product.marketOfferId }],
  });
  await buy(selection.id, product.marketOfferId, client, { expectedPriceGrosze: 2 }).expect(409);
  const order = await buy(selection.id).expect(201);
  expect(order.body).toMatchObject({ totalGrosze: 3500, paymentMethod: 'at_salon' });
  expect(
    await ctx.prisma.shopOrderItem.findMany({ where: { orderId: order.body.id } }),
  ).toMatchObject([{ recommendationId: selection.id, sellerId, productId: product.id }]);
});

it('does not queue marketing without consent and rejects a different buyer, channel, seller or product', async () => {
  await share().expect(201);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: MASTER_PICKS } })).toBe(0);
  const { id } = await read();
  const other = await login('someone@example.com');
  await ctx.http().get(mine()).set(other).expect(404);
  await buy(id, product.marketOfferId, other).expect(404);
  await buy(id, product.id).expect(404);
  await buy(id, product.marketOfferId, client, { sellerId }).expect(400);
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Brush', category: 'tools' },
  });
  const unrelated = await offer(base, card.id, 2300);
  await buy(id, unrelated.marketOfferId).expect(404);
  expect(await ctx.prisma.shopOrder.count()).toBe(0);
});

it('checks consent again when the queued message runs', async () => {
  await consent(true);
  await share().expect(201);
  await consent(false);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.lastTo(email)).toBeFalsy();
  expect(
    await ctx.prisma.notificationOutbox.findFirst({ where: { type: MASTER_PICKS } }),
  ).toMatchObject({ status: 'skipped' });
});

it('rejects unfinished visits and another specialist even with owner permissions', async () => {
  await ctx.prisma.appointment.update({ where: { id: visitId }, data: { status: 'confirmed' } });
  await share().expect(404);
  await ctx.prisma.appointment.update({ where: { id: visitId }, data: { status: 'completed' } });
  await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: null } });
  await share().expect(404);
  expect(await ctx.prisma.recommendation.count()).toBe(0);
});

it('rechecks the Market flag at notification, display and checkout without falling back to salon stock', async () => {
  await consent(true);
  await share([product.id]).expect(404);
  await share().expect(201);
  const { id } = await read();
  await ctx.prisma.product.update({ where: { id: product.id }, data: { inMarketplace: false } });
  expect(await read()).toBeNull();
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.lastTo(email)).toBeFalsy();
  await buy(id).expect(404);
  await buy(id, product.id).expect(404);
});

it('does not infer the selected market from the pickup location or a submitted offer', async () => {
  await share().expect(201);
  const { id } = await read();
  const person = await ctx.prisma.person.findUniqueOrThrow({ where: { email } });
  await ctx.prisma.clientMarket.create({ data: { personId: person.id, country: 'LV' } });
  expect(await read()).toBeNull();
  await buy(id).expect(404);
  for (const productId of [product.id, product.marketOfferId]) {
    await ctx
      .http()
      .post('/v1/client/locations/' + slug + '/shop/pickups')
      .set(client)
      .send({ locale: 'pl', pickupAt, country: 'PL', items: [{ productId, quantity: 1 }] })
      .expect(404);
  }
  expect(await ctx.prisma.shopOrder.count()).toBe(0);
});

it('compares only visible offers for the same variant and never transfers attribution', async () => {
  const other = await createOrgWithLocation(ctx, owner, 'Second');
  await ctx.prisma.location.update({
    where: { id: other.locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true, shopFulfillment: ['pickup_at_salon'] },
  });
  const seller = await verifiedSeller(ctx, other.locationId, owner.userId);
  const alternative = await offer(
    '/v1/organizations/' + other.orgId + '/locations/' + other.locationId,
    product.catalogProductId!,
    2100,
  );
  await share([alternative.marketOfferId]).expect(404);
  await share().expect(201);
  const first = await read();
  expect(first.items[0].comparisons).toMatchObject([{ seller: seller.name, priceGrosze: 2100 }]);
  await ctx.prisma.sellerCountry.deleteMany({ where: { sellerId: seller.id } });
  expect((await read()).items[0].comparisons).toEqual([]);
  await ctx.prisma.sellerCountry.deleteMany({ where: { sellerId } });
  expect(await read()).toBeNull();
  await buy(first.id).expect(404);
});

it('keeps recommendations private after a contact change and skips email when the client opted out', async () => {
  await consent(true);
  await ctx.prisma.person.update({ where: { email }, data: { receiveVisitSummary: false } });
  await share().expect(201);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: MASTER_PICKS } })).toBe(0);
  const { id } = await read();
  const replacement = 'replacement@example.com';
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { email: replacement } });
  const stranger = await login(replacement);
  const response = await ctx.http().get(mine()).set(stranger).expect(200);
  expect(response.body.selection).toBeNull();
  await buy(id, product.marketOfferId, stranger).expect(404);
});

it('keeps ordinary items separate in a mixed Market pickup and rejects guest attribution', async () => {
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Brush', category: 'tools' },
  });
  const brush = await offer(base, card.id, 2300);
  await share().expect(201);
  await share([brush.marketOfferId]).expect(409);
  const { id } = await read();
  const body = {
    locale: 'pl',
    pickupAt,
    items: [
      { productId: brush.marketOfferId, quantity: 1 },
      { productId: product.marketOfferId, recommendationId: id, quantity: 1 },
    ],
  };
  await ctx
    .http()
    .post('/v1/public/locations/' + slug + '/shop/pickups')
    .send({ ...body, email, code: '000000' })
    .expect(400);
  const order = await ctx
    .http()
    .post('/v1/client/locations/' + slug + '/shop/pickups')
    .set(client)
    .send(body)
    .expect(201);
  const rows = await ctx.prisma.shopOrderItem.findMany({ where: { orderId: order.body.id } });
  expect(rows.find((row) => row.productId === brush.id)).toMatchObject({
    recommendationId: null,
    sellerId,
  });
  expect(rows.find((row) => row.productId === product.id)).toMatchObject({
    recommendationId: id,
    sellerId,
  });
});

it('erasing the client removes the picks with the fingerprint of the e-mail', async () => {
  await share().expect(201);
  const selection = await read();
  const order = await buy(selection.id).expect(201);
  const { version } = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  const erase = base.replace(/\/locations\/.*/, '/customers/' + customerId + '/anonymize');
  await ctx.http().post(erase).set(owner.auth).send({ version }).expect(200);
  expect(await ctx.prisma.recommendation.count()).toBe(0);
  expect(await ctx.prisma.recommendationItem.count()).toBe(0);
  // The sale itself stays in the shop's records.
  expect(await ctx.prisma.shopOrderItem.count({ where: { orderId: order.body.id } })).toBe(1);
});

it('refuses another salon’s visit and drops queued mail after erasure', async () => {
  await consent(true);
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreign =
    '/v1/organizations/' +
    other.orgId +
    '/locations/' +
    other.locationId +
    '/appointments/' +
    visitId +
    '/picks';
  await ctx.http().get(foreign).set(owner.auth).expect(404);
  await ctx
    .http()
    .post(foreign)
    .set(owner.auth)
    .send({ marketOfferIds: [product.marketOfferId] })
    .expect(404);
  expect(await ctx.prisma.recommendation.count()).toBe(0);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: MASTER_PICKS } })).toBe(0);
  await share().expect(201);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: MASTER_PICKS } })).toBe(1);
  const { version } = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  const erase = base.replace(/\/locations\/.*/, '/customers/' + customerId + '/anonymize');
  await ctx.http().post(erase).set(owner.auth).send({ version }).expect(200);
  await share().expect(404);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.lastTo(email)).toBeFalsy();
});
