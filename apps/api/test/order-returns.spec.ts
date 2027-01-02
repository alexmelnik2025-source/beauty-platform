import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { forgetOrders } from '../src/shop/market-orders';
import { heldQuantities } from '../src/shop/put-aside';
import { ShippingMail } from '../src/shop/shipping-mail';
import {
  createTestApp,
  resetState,
  signUp,
  createOrgWithLocation,
  LEGAL_TEXTS,
  LOCATION,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { clientLogin, type Auth } from './market-fixture';
import { phoneImage, sampleImage } from './profile-image';

let ctx: TestContext, owner: SignedInUser, buyer: Auth;
let orgId: string,
  locationId: string,
  shop: string,
  id: string,
  mine: string,
  order: string,
  productId: string,
  first: string,
  second: string;
const email = 'buyer@example.org',
  seller = 'seller@example.org',
  zone = 'Europe/Warsaw';
const today = () => localToday(Date.now(), zone);
const ship = { status: 'shipped', carrier: 'dpd', trackingNumber: 'TEST-101' };
const change = (action: object) =>
  ctx
    .http()
    .post(order + '/status')
    .set(owner.auth)
    .send(action);
const state = () =>
  ctx
    .http()
    .get(mine + '/returns')
    .set(buyer)
    .expect(200);
const cancel = () =>
  ctx
    .http()
    .post(mine + '/cancel')
    .set(buyer);
const line = (orderItemId = first, quantity = 1) => ({ orderItemId, quantity });
const submit = (data: object = {}) =>
  ctx
    .http()
    .post(mine + '/returns')
    .set(buyer)
    .send({ requestId: randomUUID(), kind: 'withdrawal', items: [line()], ...data });
const decide = (claim: string, data: object, user = owner) =>
  ctx
    .http()
    .post(order + '/returns/' + claim + '/status')
    .set(user.auth)
    .send(data);
const stock = async () =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
const held = async () => (await heldQuantities(ctx.prisma, [productId])).get(productId) ?? 0;
const refund = (refundGrosze = 1000) => ({ status: 'refunded', refundGrosze, refundDate: today() });
async function dispatch(delivered = true) {
  await change({ status: 'accepted' }).expect(200);
  await change(ship).expect(200);
  if (delivered) await change({ status: 'delivered' }).expect(200);
}
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  buyer = await clientLogin(ctx, email);
  const salon = await createOrgWithLocation(ctx, owner, 'Test Studio');
  ({ orgId, locationId } = salon);
  const base = '/v1/organizations/' + orgId + '/locations/' + locationId;
  shop = base + '/shop';
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: {
      ...LEGAL_TEXTS,
      onlineBookingEnabled: true,
      shopFulfillment: ['shipping'],
      shippingPriceGrosze: 500,
      email: seller,
    },
  });
  async function product(name: string) {
    const { body } = await ctx
      .http()
      .post(base + '/products')
      .set(owner.auth)
      .send({ name, priceGrosze: 1000, stockQuantity: 5, inSalonShop: true })
      .expect(201);
    return body.id as string;
  }
  productId = await product('Wosk');
  const other = await product('Krem');
  const placed = await ctx
    .http()
    .post('/v1/client/locations/' + salon.slug + '/shop/orders')
    .set(buyer)
    .send({
      name: 'Ewa',
      phone: '+48600100200',
      street: 'Testowa 1',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      locale: 'pl',
      items: [
        { productId, quantity: 3 },
        { productId: other, quantity: 1 },
      ],
    })
    .expect(201);
  id = placed.body.id;
  order = shop + '/orders/' + id;
  mine = '/v1/client/shop/orders/' + id;
  const { body } = await state();
  expect(registeredResponseSchema('OrderReturns').parse(body)).toEqual(body);
  first = body.items.find((i: { name: string }) => i.name === 'Wosk').orderItemId;
  second = body.items.find((i: { name: string }) => i.name === 'Krem').orderItemId;
});

it.each(['new', 'accepted'])(
  'cancels an order in %s once and releases only its holds',
  async (status) => {
    if (status === 'accepted') await change({ status }).expect(200);
    await submit().expect(409);
    expect(await held()).toBe(3);
    await Promise.all([cancel().expect(200), cancel().expect(200)]);
    expect(await held()).toBe(0);
    expect(await stock()).toBe(5);
    expect((await state()).body.status).toBe('cancelled');
    await change(ship).expect(409);
    const mail = await ctx.prisma.shopOrderMail.findMany({
      where: { orderId: id, subject: 'Zamówienie anulowane' },
    });
    expect(mail.map((m) => m.recipient).sort()).toEqual([email, seller]);
  },
);

it('serializes a buyer cancellation against dispatch', async () => {
  await change({ status: 'accepted' }).expect(200);
  const results = await Promise.all([cancel(), change(ship)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await held()).toBe((await state()).body.status === 'cancelled' ? 0 : 3);
});

it('handles withdrawal in transit without creating a sale, payment or extra stock', async () => {
  await dispatch(false);
  await cancel().expect(409);
  const { body: c } = await submit({ items: [line(first, 3), line(second)] }).expect(201);
  await change({ status: 'cancelled' }).expect(409);
  await decide(c.id, { status: 'accepted' }).expect(200);
  expect(await held()).toBe(3);
  await decide(c.id, { status: 'received', resellable: [line(first, 2), line(second)] }).expect(
    200,
  );
  expect(await held()).toBe(0);
  expect(await stock()).toBe(4);
  expect(await ctx.prisma.productSale.count()).toBe(0);
  await decide(c.id, refund()).expect(409);
  await change({ status: 'delivered' }).expect(409);
});

it('checks the inclusive local deadline, but still accepts complaints and requires a reason for rejection', async () => {
  await dispatch();
  const setDay = (days: number) =>
    ctx.prisma.shopOrder.update({
      where: { id },
      data: { deliveredAt: new Date(zonedToInstant(addDays(today(), -days), 1, zone)) },
    });
  await setDay(14);
  expect((await state()).body).toMatchObject({ canWithdraw: true, withdrawalThrough: today() });
  await submit().expect(201);
  await setDay(15);
  expect((await submit().expect(409)).body.error.code).toBe('WITHDRAWAL_EXPIRED');
  for (const kind of ['damaged', 'wrong_item', 'complaint']) {
    await submit({ kind, description: '  ' }).expect(400);
    const { body: c } = await submit({ kind, description: 'Inne opakowanie' }).expect(201);
    await decide(c.id, { status: 'rejected', rejectionReason: ' ' }).expect(400);
    await decide(c.id, { status: 'rejected', rejectionReason: 'Produkt zgodny z opisem' }).expect(
      200,
    );
    await decide(c.id, { status: 'accepted' }).expect(409);
    expect((await state()).body.returns).toContainEqual(
      expect.objectContaining({ id: c.id, rejectionReason: 'Produkt zgodny z opisem' }),
    );
  }
});

it('counts active quantities across requests and prevents duplicate lines, foreign lines and overbooking', async () => {
  await dispatch();
  await submit({ items: [line(), line(first.toUpperCase())] }).expect(400);
  await submit({ items: [line(randomUUID())] }).expect(409);
  await submit({ items: [line(first, 4)] }).expect(409);
  const results = await Promise.all([
    submit({ items: [line(first, 2)] }),
    submit({ items: [line(first, 2)] }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  await submit({ items: [line(first), line(second)] }).expect(201);
  expect((await state()).body.canWithdraw).toBe(false);
});

it('restocks only inspected pieces and records a single external refund with two notifications per step', async () => {
  await dispatch(false);
  const request = { requestId: randomUUID(), items: [line(first, 2)] };
  const [{ body: c }, retry] = await Promise.all([
    submit(request).expect(201),
    submit(request).expect(201),
  ]);
  expect(retry.body).toEqual(c);
  expect(registeredResponseSchema('OrderReturn').parse(c)).toEqual(c);
  await submit({ ...request, items: [line()] }).expect(422);
  await change({ status: 'delivered' }).expect(200);
  const receipt = { status: 'received', resellable: [line()] };
  await decide(c.id, receipt).expect(409);
  await decide(c.id, { status: 'accepted' }).expect(200);
  await decide(c.id, refund()).expect(409);
  await decide(c.id, { ...receipt, resellable: [line(first, 3)] }).expect(409);
  await decide(c.id, { ...receipt, resellable: [line(second)] }).expect(409);
  expect(await stock()).toBe(2);
  await Promise.all([decide(c.id, receipt).expect(200), decide(c.id, receipt).expect(200)]);
  await decide(c.id, { ...receipt, resellable: [] }).expect(409);
  expect(await stock()).toBe(3);
  expect(await ctx.prisma.stockMovement.count({ where: { productId, change: 1 } })).toBe(1);
  await decide(c.id, refund(0)).expect(400);
  await decide(c.id, refund(1.5)).expect(400);
  await decide(c.id, refund(2501)).expect(409);
  await decide(c.id, { ...refund(), refundDate: addDays(today(), 1) }).expect(409);
  await Promise.all([
    decide(c.id, refund(2500)).expect(200),
    decide(c.id, refund(2500)).expect(200),
  ]);
  await decide(c.id, refund(1000)).expect(409);
  expect((await state()).body.returns[0]).toMatchObject({
    ...refund(2500),
    items: [{ ...line(first, 2), resellable: 1 }],
  });
  for (const recipient of [email, seller]) {
    expect(
      await ctx.prisma.shopOrderMail.count({
        where: {
          orderId: id,
          recipient,
          subject: {
            in: [
              'Zgłoszenie wysłane',
              'Zgłoszenie przyjęte',
              'Towar odebrany przez sprzedawcę',
              'Sprzedawca potwierdził zwrot pieniędzy',
            ],
          },
        },
      }),
    ).toBe(4);
  }
  await ctx.app.get(ShippingMail).flush();
  expect(ctx.mail.lastTo(email)?.text).toContain('25.00 PLN');
  expect(ctx.mail.lastTo(seller)?.text).not.toContain(email);
  const next = (await submit().expect(201)).body;
  await decide(next.id, { status: 'accepted' }).expect(200);
  await decide(next.id, { status: 'received', resellable: [] }).expect(200);
  await decide(next.id, refund(1001)).expect(409);
  await decide(next.id, refund()).expect(200);
  expect(await stock()).toBe(3);
});

it('requires the verified buyer, supports a guest with that email and excludes pickups', async () => {
  const other = await clientLogin(ctx, 'other@example.org');
  await ctx
    .http()
    .get(mine + '/returns')
    .expect(401);
  await ctx
    .http()
    .post(mine + '/cancel')
    .set(other)
    .expect(404);
  await ctx
    .http()
    .get(mine + '/returns')
    .set(other)
    .expect(404);
  await ctx.prisma.shopOrder.update({ where: { id }, data: { personId: null } });
  await ctx
    .http()
    .get(mine + '/returns')
    .set(other)
    .expect(404);
  await state();
  await ctx.prisma.shopOrder.update({ where: { id }, data: { pickupAt: new Date() } });
  await cancel().expect(404);
  await submit().expect(404);
  await ctx.prisma.shopOrder.update({ where: { id }, data: { pickupAt: null } });
  await cancel().expect(200);
});

it('limits photos to four private, decoded images, clears metadata and forgets claim content', async () => {
  await dispatch();
  const c = (await submit({ kind: 'damaged', description: 'Pęknięta butelka' }).expect(201)).body;
  const path = mine + '/returns/' + c.id + '/photos/';
  const bytes = await phoneImage();
  const upload = (slot: number, data = bytes, auth = buyer) =>
    ctx
      .http()
      .put(path + slot)
      .set(auth)
      .set('Content-Type', 'image/jpeg')
      .send(data);
  const other = await clientLogin(ctx, 'other@example.org');
  await upload(1, bytes, other).expect(404);
  await upload(1, Buffer.from('invalid')).expect(415);
  await upload(0).expect(400);
  await upload(5).expect(400);
  await Promise.all([1, 1, 2, 3, 4].map((slot) => upload(slot).expect(204)));
  await upload(1, await sampleImage('jpeg')).expect(409);
  expect((await state()).body.returns[0].photoSlots).toEqual([1, 2, 3, 4]);
  await ctx
    .http()
    .get(path + '1')
    .set(other)
    .expect(404);
  const file = await ctx
    .http()
    .get(path + '1')
    .set(buyer)
    .expect(200);
  expect(file.headers['cache-control']).toContain('no-store');
  expect((await sharp(file.body).metadata()).exif).toBeUndefined();
  await decide(c.id, { status: 'accepted' }).expect(200);
  await upload(1).expect(409);
  await ctx.prisma.$transaction((tx) => forgetOrders(tx, email, orgId));
  expect(await ctx.prisma.shopReturnPhoto.count()).toBe(0);
  expect(
    (await ctx.prisma.shopReturn.findUniqueOrThrow({ where: { id: c.id } })).description,
  ).toBeNull();
  await ctx
    .http()
    .get(path + '1')
    .set(buyer)
    .expect(404);
});

it('keeps decisions, photos and the list inside the assigned shop and active team', async () => {
  await dispatch();
  const c = (await submit({ kind: 'wrong_item', description: 'Inny kolor' }).expect(201)).body;
  const path = '/returns/' + c.id + '/photos/1';
  await ctx
    .http()
    .put(mine + path)
    .set(buyer)
    .set('Content-Type', 'image/jpeg')
    .send(await sampleImage('jpeg'))
    .expect(204);
  const branch = await ctx
    .http()
    .post('/v1/organizations/' + orgId + '/locations')
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Oddział' })
    .expect(201);
  const foreign = await createOrgWithLocation(ctx, owner, 'Other');
  async function check(user: SignedInUser, expected: number, at = shop) {
    const list = await ctx
      .http()
      .get(at + '/returns')
      .set(user.auth)
      .expect(expected);
    if (expected === 200) {
      expect(registeredResponseSchema('SalonReturns').parse(list.body)).toEqual(list.body);
      expect(list.body.orders[0].returns[0].id).toBe(c.id);
      expect(list.text).not.toContain(email);
      expect(list.text).not.toContain('Testowa');
    }
    const prefix = at + '/orders/' + id;
    await ctx
      .http()
      .get(prefix + path)
      .set(user.auth)
      .expect(expected);
    await ctx
      .http()
      .post(prefix + '/returns/' + c.id + '/status')
      .set(user.auth)
      .send({ status: 'accepted' })
      .expect(expected);
  }
  await check(owner, 200);
  const user = await signUp(ctx, 'member@example.org');
  const member = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'manager',
      locations: { create: { locationId } },
    },
  });
  await check(user, 200);
  await check(user, 404, shop.replace(locationId, branch.body.id));
  await check(
    user,
    404,
    shop.replace(orgId, foreign.orgId).replace(locationId, foreign.locationId),
  );
  await ctx
    .http()
    .get(order.replace(locationId, branch.body.id) + path)
    .set(owner.auth)
    .expect(404);
  await ctx
    .http()
    .post(
      order.replace(orgId, foreign.orgId).replace(locationId, foreign.locationId) +
        '/returns/' +
        c.id +
        '/status',
    )
    .set(owner.auth)
    .send({ status: 'accepted' })
    .expect(404);
  const where = { id: member.id };
  for (const staffAccess of ['reception', 'specialist', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({ where, data: { role: 'staff', staffAccess } });
    await check(user, 403);
  }
  await ctx.prisma.membership.update({
    where,
    data: { permissionOverrides: { manageShop: true, viewClientContacts: false } },
  });
  await check(user, 200);
  await ctx.prisma.membership.delete({ where });
  await check(user, 404);
});

it('does not add stock for an untracked sale if counting began later', async () => {
  const where = { id: productId };
  await ctx.prisma.product.update({ where, data: { stockQuantity: null } });
  await dispatch();
  await ctx.prisma.product.update({ where, data: { stockQuantity: 7 } });
  const { body: claim } = await submit().expect(201);
  await decide(claim.id, { status: 'accepted' }).expect(200);
  await decide(claim.id, { status: 'received', resellable: [line()] }).expect(200);
  expect(await stock()).toBe(7);
  expect(await ctx.prisma.stockMovement.count({ where: { productId, kind: 'sale_removed' } })).toBe(
    0,
  );
});

it('does not let simultaneous refunds use the shipping fee twice', async () => {
  await dispatch();
  const claims = [];
  for (const orderItemId of [first, second]) {
    const { body: claim } = await submit({ items: [line(orderItemId)] }).expect(201);
    await decide(claim.id, { status: 'accepted' }).expect(200);
    await decide(claim.id, { status: 'received', resellable: [] }).expect(200);
    claims.push(claim.id);
  }
  const results = await Promise.all(claims.map((claim) => decide(claim, refund(1500))));
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await ctx.prisma.shopReturn.count({ where: { status: 'refunded' } })).toBe(1);
  expect(await stock()).toBe(2);
});
