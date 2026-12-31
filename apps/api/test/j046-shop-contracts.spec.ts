import { randomUUID } from 'node:crypto';
import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { ShippingMail } from '../src/shop/shipping-mail';
import { orderFields, ticketMedia } from '../src/shop/shipping.schemas';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { sampleImage } from './profile-image';
import { submission } from './seller-fixture';

let ctx: TestContext;
let owner: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let base: string;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  salon = await createOrgWithLocation(ctx, owner, 'Studio');
  base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
});

// openapi.spec.ts checks the saved document against these same registered schemas.
async function response(request: Test, status: number, schema: string) {
  const { body } = await request.expect(status);
  expect(registeredResponseSchema(schema).parse(body), schema).toEqual(body);
  return body;
}
async function error(request: Test, status = 400, code = 'VALIDATION_ERROR') {
  const { body } = await request.expect(status);
  expectError(body, code);
}
const missing = (request: Test) => error(request, 404, 'NOT_FOUND');
const get = (path: string) => ctx.http().get(path).set(owner.auth);
const post = (path: string) => ctx.http().post(path).set(owner.auth);

it('keeps legal and contact details inside the seller profile', async () => {
  const sellers = `/v1/organizations/${salon.orgId}/sellers`;
  const create = (name: string, locationIds: string[] = []) =>
    post(sellers).set('Idempotency-Key', randomUUID()).send({ name, locationIds });
  expect(await response(get(sellers), 200, 'Sellers')).toEqual([]);
  await error(create(''));
  await response(create('Online'), 201, 'Seller');
  const seller = await response(create('Studio', [salon.locationId]), 201, 'Seller');
  const path = sellers + '/' + seller.id;
  const profile = path + '/profile';
  expect(await response(get(profile), 200, 'SellerProfile')).toMatchObject({
    profile: null,
    permittedCountries: [],
  });
  const submit = (data: object) => ctx.http().put(profile).set(owner.auth).send(data);
  await error(submit({ ...submission, acceptAgreement: false }));
  const saved = await response(submit(submission), 200, 'SellerProfile');
  expect(saved.profile).toMatchObject({ vatId: null, contactEmail: submission.contactEmail });
  expect(await response(get(profile), 200, 'SellerProfile')).toEqual(saved);
  expect(await response(get(path), 200, 'Seller')).toEqual(saved.seller);
  expect(await response(get(sellers), 200, 'Sellers')).toContainEqual(saved.seller);
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreign = sellers.replace(salon.orgId, other.orgId);
  await missing(get(foreign + '/' + seller.id));
  await missing(get(foreign + '/' + seller.id + '/profile'));
  await missing(get(sellers.replace(salon.orgId, randomUUID())));
});

it('returns empty search, sparse and populated cards and a bodyless photo deletion', async () => {
  const catalog = base + '/shop/catalog';
  expect((await response(get(catalog), 200, 'CatalogSearch')).products).toEqual([]);
  await error(get(catalog).query({ limit: 0 }));
  await error(post(catalog).send({ name: '' }));
  const card = await response(post(catalog).send({ name: 'Clay' }), 201, 'CatalogProduct');
  expect(card).toMatchObject({ ean: null, brand: null, photoId: null, offeredHere: null });
  const path = catalog + '/' + card.id;
  expect(await response(get(path), 200, 'CatalogProduct')).toEqual(card);
  await missing(get(catalog + '/' + randomUUID()));
  const patch = (data: object) => ctx.http().patch(path).set(owner.auth).send(data);
  await error(patch({ name: '' }));
  await response(patch({ brand: 'Studio', description: 'Matte finish' }), 200, 'CatalogProduct');
  const upload = () =>
    ctx
      .http()
      .put(path + '/photo')
      .set(owner.auth)
      .set('Content-Type', 'image/png');
  const photo = await response(upload().send(await sampleImage('png')), 200, 'Photo');
  const populated = await response(get(path), 200, 'CatalogProduct');
  expect(populated).toMatchObject({ brand: 'Studio', photoId: photo.id });
  expect((await response(get(catalog), 200, 'CatalogSearch')).products).toEqual([populated]);
  const remove = () =>
    ctx
      .http()
      .delete(path + '/photo')
      .set(owner.auth);
  expect((await remove().expect(204)).text).toBe('');
  await missing(remove());
  await missing(
    ctx
      .http()
      .put(catalog + '/' + randomUUID() + '/photo')
      .set(owner.auth)
      .set('Content-Type', 'image/png')
      .send(await sampleImage('png')),
  );
});

it('keeps staged photos and incomplete drafts scoped to their salon', async () => {
  const form = base + '/shop/catalog/form';
  const settings = () => response(get(form), 200, 'ProductFormSettings');
  expect((await settings()).drafts).toEqual([]);
  await error(post(form).send({ name: 'Clay', status: 'active' }));
  await response(post(form).send({ name: 'Clay', status: 'draft' }), 201, 'SavedProductForm');
  expect((await settings()).drafts).toHaveLength(1);
  const photos = form + '/photos';
  const image = await sampleImage('png');
  const upload = (path: string) => post(path).set('Content-Type', 'image/png').send(image);
  const photo = await response(upload(photos), 201, 'Photo');
  expect(await response(get(photos + '/' + photo.id), 200, 'StagedProductPhoto')).toMatchObject({
    id: photo.id,
    uri: expect.stringMatching(/^data:image\//),
  });
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreignForm = `/v1/organizations/${other.orgId}/locations/${other.locationId}/shop/catalog/form`;
  await missing(get(foreignForm + '/photos/' + photo.id));
  const wrong = form.replace(salon.locationId, other.locationId);
  await missing(get(wrong));
  await missing(upload(wrong + '/photos'));
  await response(
    post(form).send({ name: 'Wax', status: 'active', priceGrosze: 500, photoIds: [photo.id] }),
    201,
    'SavedProductForm',
  );
});

async function staffAndService() {
  const service = await post(base + '/services')
    .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 1000 })
    .expect(201);
  const staff = await post(base + '/staff')
    .send({ displayName: 'Ola', serviceIds: [service.body.id] })
    .expect(201);
  return { staffId: staff.body.id as string, serviceId: service.body.id as string };
}
async function product() {
  const { body } = await post(base + '/products')
    .send({ name: 'Wax', priceGrosze: 3000, stockQuantity: 5, inSalonShop: true })
    .expect(201);
  return body.id as string;
}

it('lists visit reservations without a client card and records handover and cancellation', async () => {
  const { locationId } = salon;
  const endAt = new Date(Date.now() - 3600000);
  const visit = await ctx.prisma.appointment.create({
    data: {
      ...(await staffAndService()),
      locationId,
      status: 'completed',
      source: 'manual',
      durationMinutes: 30,
      bufferMinutes: 0,
      priceGrosze: 1000,
      startAt: new Date(endAt.getTime() - 1800000),
      endAt,
      blockedUntil: endAt,
    },
  });
  const path = base + '/appointments/' + visit.id + '/reservations';
  const queue = base + '/shop/reservations';
  expect((await response(get(path), 200, 'VisitReservations')).reservations).toEqual([]);
  expect((await response(get(queue), 200, 'ShopOrders')).orders).toEqual([]);
  await error(get(queue).query({ status: 'unknown' }));
  await missing(get(path.replace(visit.id, randomUUID())));
  const reserve = (productId: string | null) =>
    ctx.prisma.productReservation.create({
      data: {
        locationId,
        appointmentId: visit.id,
        productId,
        name: 'Wax',
        quantity: 1,
        unitPriceGrosze: 3000,
      },
    });
  const current = await reserve(await product());
  const removed = await reserve(null);
  const waiting = await response(get(queue), 200, 'ShopOrders');
  expect(waiting.orders).toHaveLength(2);
  expect(waiting.orders).toContainEqual(
    expect.objectContaining({
      productId: null,
      clientName: null,
      clientPhone: null,
      photoId: null,
    }),
  );
  const hand = path + '/' + current.id + '/hand-over';
  const cancel = path + '/' + removed.id + '/cancel';
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreign = base.replace(salon.orgId, other.orgId).replace(locationId, other.locationId);
  await missing(post(hand.replace(base, foreign)));
  await missing(post(cancel.replace(base, foreign)));
  expect((await response(get(path), 200, 'VisitReservations')).toHandGrosze).toBe(6000);
  await missing(post(path + '/' + removed.id + '/hand-over'));
  const cancelled = await response(post(cancel), 200, 'VisitReservations');
  expect(cancelled.toHandGrosze).toBe(3000);
  await error(post(cancel), 409, 'NOT_RESERVED');
  const handed = await response(post(hand), 200, 'VisitReservations');
  expect(handed.toHandGrosze).toBe(0);
  await error(post(hand), 409, 'NOT_RESERVED');
  const done = await response(get(queue).query({ status: 'done' }), 200, 'ShopOrders');
  expect(done.orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: removed.id, status: 'cancelled' }),
      expect.objectContaining({ id: current.id, status: 'handed', saleId: expect.any(String) }),
    ]),
  );
});

const email = 'guest@example.org';
async function checkout() {
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: {
      onlineBookingEnabled: true,
      ...LEGAL_TEXTS,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
    },
  });
  const shop = '/v1/public/locations/' + salon.slug + '/shop';
  const items = [{ productId: await product(), quantity: 1 }];
  async function guest() {
    await response(
      ctx
        .http()
        .post(shop + '/orders/code')
        .send({ email }),
      202,
      'ShippingCodeSent',
    );
    const code = ctx.mail.lastTo(email)?.text.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeTruthy();
    return { email, code, items };
  }
  return { shop, guest };
}

const hiddenContacts = { email: null, phone: null, street: null, postalCode: null, city: null };
it('keeps courier contacts out of tracking and rejects status changes at another salon', async () => {
  const { shop, guest } = await checkout();
  const orders = base + '/shop/orders';
  expect((await response(get(orders), 200, 'ShippingOrders')).orders).toEqual([]);
  await error(
    ctx
      .http()
      .post(shop + '/orders/code')
      .send({ email: 'invalid' }),
  );
  await error(
    ctx
      .http()
      .post(shop + '/orders')
      .send({}),
  );
  const address = {
    name: 'Anna',
    phone: '+48600100200',
    street: 'Polna 2',
    postalCode: '00-001',
    city: 'Warszawa',
    country: 'PL',
  };
  const delivery = { ...(await guest()), ...address };
  const order = await response(
    ctx
      .http()
      .post(shop + '/orders')
      .send(delivery),
    201,
    'ShippingOrder',
  );
  expect(order).toMatchObject({ ...address, email, totalGrosze: 4500, trackingNumber: null });
  await ctx.app.get(ShippingMail).flush();
  const link = ctx.mail.lastTo(email)!.text.match(/http\S+/)![0]!;
  const tracking = new URL(link).pathname;
  expect(await response(ctx.http().get(tracking), 200, 'ShippingOrder')).toMatchObject({
    ...hiddenContacts,
    id: order.id,
  });
  await missing(ctx.http().get('/v1/public/shop/orders/unknown'));
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  await missing(get(orders.replace(salon.locationId, other.locationId)));
  const change = orders + '/' + order.id + '/status';
  await missing(
    post(change.replace(salon.orgId, other.orgId).replace(salon.locationId, other.locationId)).send(
      { status: 'accepted' },
    ),
  );
  expect((await response(get(orders), 200, 'ShippingOrders')).orders).toEqual([order]);
  expect(
    await response(post(change).send({ status: 'accepted' }), 200, 'ShippingOrder'),
  ).toMatchObject({ status: 'accepted' });
  await error(post(change).send({ status: 'accepted' }), 409, 'INVALID_ORDER_STATUS');
  const staff = await signUp(ctx, 'shop@example.org');
  await ctx.prisma.membership.create({
    data: {
      userId: staff.userId,
      organizationId: salon.orgId,
      role: 'staff',
      staffAccess: 'specialist_pro',
      permissionOverrides: { manageShop: true },
      locations: { create: { locationId: salon.locationId } },
    },
  });
  const list = await response(ctx.http().get(orders).set(staff.auth), 200, 'ShippingOrders');
  expect(list.orders).toMatchObject([{ id: order.id, ...hiddenContacts }]);
  const cancelled = await response(
    ctx.http().post(change).set(staff.auth).send({ status: 'cancelled' }),
    200,
    'ShippingOrder',
  );
  expect(cancelled).toMatchObject({ status: 'cancelled', ...hiddenContacts });
});

// The mobile ticket and its PATCH are intentionally outside the public SDK.
const ticket = orderFields.extend({
  salonName: z.string(),
  salonAddress: z.string(),
  salonSlug: z.string(),
  items: z.array(orderFields.shape.items.element.extend({ brand: z.string().nullable() })),
});
it('returns a pickup schedule, a regular order and a separately editable mobile ticket', async () => {
  const { shop, guest } = await checkout();
  const pickups = shop + '/pickups';
  const schedule = () => response(ctx.http().get(pickups), 200, 'PickupSchedule');
  expect((await schedule()).days).toEqual([]);
  await missing(ctx.http().get(pickups.replace(salon.slug, 'unknown')));
  await error(ctx.http().post(pickups).send({}));
  const tz = 'Europe/Warsaw';
  const day = addDays(localToday(Date.now(), tz), 2);
  const at = (minute: number) => new Date(zonedToInstant(day, minute, tz)).toISOString();
  const { staffId } = await staffAndService();
  await ctx.prisma.workingHoursOverride.create({
    data: { staffId, date: new Date(day), startMinute: 600, endMinute: 660 },
  });
  expect((await schedule()).days).toContainEqual(
    expect.objectContaining({
      date: day,
      slots: expect.arrayContaining([expect.objectContaining({ pickupAt: at(600) })]),
    }),
  );
  const pickup = { ...(await guest()), pickupAt: at(600) };
  const order = await response(ctx.http().post(pickups).send(pickup), 201, 'ShippingOrder');
  expect(order).toMatchObject({
    ...hiddenContacts,
    email,
    paymentMethod: 'at_salon',
    pickupAt: at(600),
  });
  const mobilePickup = { ...(await guest()), pickupAt: at(600) };
  const { body } = await ctx
    .http()
    .post(pickups)
    .set('Accept', ticketMedia)
    .send(mobilePickup)
    .expect(201);
  const mobile = ticket
    .extend({ editToken: z.string().min(1), statusToken: z.string().min(1) })
    .parse(body);
  const edit = (token: string) =>
    ctx
      .http()
      .patch('/v1/public/shop/pickups/' + mobile.id)
      .set('x-pickup-token', token)
      .send({ pickupAt: at(615) });
  await missing(edit(mobile.statusToken));
  const updated = ticket.parse((await edit(mobile.editToken).expect(200)).body);
  expect(updated).toMatchObject({ id: mobile.id, pickupAt: at(615) });
  const status = await response(
    ctx.http().get('/v1/public/shop/orders/' + mobile.statusToken),
    200,
    'ShippingOrder',
  );
  expect(status).toMatchObject({ ...hiddenContacts, pickupAt: at(615) });
});
