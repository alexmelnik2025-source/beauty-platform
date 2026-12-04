import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ShippingMail } from '../src/shop/shipping-mail';
import { ReservationsService } from '../src/shop/reservations.service';
import { localToday } from '../src/scheduling/time';
import {
  createTestApp,
  resetState,
  createOrgWithLocation,
  signUp,
  LEGAL_TEXTS,
  type TestContext,
  type SignedInUser,
} from './helpers';

let ctx: TestContext,
  owner: SignedInUser,
  locationId: string,
  orgId: string,
  slug: string,
  base: string,
  checkout: string,
  productId: string;
const address = {
  name: 'Anna',
  phone: '+48600100200',
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  locale: 'pl',
};
const email = 'anna@example.org';
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Salon'));
  base = '/v1/organizations/' + orgId + '/locations/' + locationId;
  checkout = '/v1/public/locations/' + slug + '/shop/orders';
  const settings = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({
      version: settings.body.version,
      ...LEGAL_TEXTS,
      onlineBookingEnabled: true,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
      freeShippingFromGrosze: 6000,
      shippingNote: 'Kurier',
      email: 'orders@example.org',
    })
    .expect(200);
  const product = await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({ name: 'Wosk', priceGrosze: 3000, stockQuantity: 2, inSalonShop: true })
    .expect(201);
  productId = product.body.id;
});
async function guest(recipient = email, quantity = 1) {
  await ctx
    .http()
    .post(checkout + '/code')
    .send({ email: recipient })
    .expect(202);
  const code = ctx.mail.lastTo(recipient)?.text.match(/\b\d{6}\b/)?.[0];
  expect(code).toBeTruthy();
  return { ...address, email: recipient, code, items: [{ productId, quantity }] };
}
const change = (id: string, data: object) =>
  ctx
    .http()
    .post(base + '/shop/orders/' + id + '/status')
    .set(owner.auth)
    .send(data);

describe('courier delivery', () => {
  it('validates Polish addresses and codes, releases cancelled items and charges below the threshold', async () => {
    const body = await guest();
    for (const invalid of [
      { country: 'DE' },
      { postalCode: '00001' },
      { street: '  ' },
      { code: body.code === '000000' ? '999999' : '000000' },
    ]) {
      await ctx
        .http()
        .post(checkout)
        .send({ ...body, ...invalid })
        .expect(400);
    }
    const order = await ctx.http().post(checkout).send(body).expect(201);
    expect(order.body).toMatchObject({ status: 'new', shippingGrosze: 1500, totalGrosze: 4500 });
    await change(order.body.id, { status: 'delivered' }).expect(409);
    await change(order.body.id, { status: 'cancelled' }).expect(200);
    expect(
      (
        await ctx
          .http()
          .get(base + '/products')
          .set(owner.auth)
      ).body.reserved,
    ).toEqual([]);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    await ctx.http().post(checkout).send(body).expect(400);
  });
  it('snapshots prices, sends tracking, and books a single COD sale on delivery', async () => {
    const body = await guest(email, 2);
    const order = await ctx.http().post(checkout).send(body).expect(201);
    expect(order.body).toMatchObject({
      shippingGrosze: 0,
      totalGrosze: 6000,
      items: [{ name: 'Wosk', unitPriceGrosze: 3000, quantity: 2 }],
    });
    await ctx.prisma.product.update({
      where: { id: productId },
      data: { name: 'Wax', priceGrosze: 4000 },
    });
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.lastTo('orders@example.org')?.text).toContain(order.body.id);
    const link = ctx.mail.lastTo(email)!.text.match(/http\S+/)![0];
    expect((await ctx.http().get(new URL(link).pathname).expect(200)).body.status).toBe('new');
    await change(order.body.id, { status: 'accepted' }).expect(200);
    await change(order.body.id, {
      status: 'shipped',
      carrier: 'dpd',
      trackingNumber: 'PL123',
    }).expect(200);
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.lastTo(email)?.text).toContain(
      'https://tracktrace.dpd.com.pl/parcelDetails?p1=PL123',
    );
    const attempts = await Promise.all([
      change(order.body.id, { status: 'delivered' }),
      change(order.body.id, { status: 'delivered' }),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      { appointmentId: null, quantity: 2, name: 'Wosk', unitPriceGrosze: 3000 },
    ]);
    expect(await ctx.prisma.stockMovement.findMany({ where: { kind: 'sale' } })).toMatchObject([
      { change: -2, quantityAfter: 0 },
    ]);
    const till = await ctx
      .http()
      .get(base + '/reports/till-close')
      .query({ date: localToday(Date.now(), 'Europe/Warsaw') })
      .set(owner.auth)
      .expect(200);
    expect(till.body.otherPayments).toContainEqual(
      expect.objectContaining({ method: 'other', cashOnDeliveryGrosze: 6000, totalGrosze: 6000 }),
    );
  });
  it('grants the last piece to only one concurrent order', async () => {
    await ctx.prisma.product.update({ where: { id: productId }, data: { stockQuantity: 1 } });
    const bodies = [await guest(), await guest('other@example.org')];
    const results = await Promise.all(bodies.map((body) => ctx.http().post(checkout).send(body)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ctx.prisma.shopOrder.count()).toBe(1);
  });
  it('serializes a delivery and a visit reservation for the last piece', async () => {
    await ctx.prisma.product.update({ where: { id: productId }, data: { stockQuantity: 1 } });
    const service = await ctx
      .http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ name: 'Haircut', durationMinutes: 30, priceGrosze: 1000 })
      .expect(201);
    const staff = await ctx
      .http()
      .post(base + '/staff')
      .set(owner.auth)
      .send({ displayName: 'Ola', serviceIds: [service.body.id] })
      .expect(201);
    const end = new Date(Date.now() + 9000000);
    const visit = await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId: staff.body.id,
        serviceId: service.body.id,
        startAt: new Date(end.getTime() - 1800000),
        endAt: end,
        blockedUntil: end,
        status: 'confirmed',
        source: 'online',
        priceGrosze: 1000,
        durationMinutes: 30,
        bufferMinutes: 0,
      },
    });
    const body = await guest();
    const [delivery, reservation] = await Promise.all([
      ctx.http().post(checkout).send(body),
      ctx.app
        .get(ReservationsService)
        .reserve(visit, { id: locationId }, { productId, quantity: 1 })
        .then(
          () => 201,
          (err: { getStatus(): number }) => err.getStatus(),
        ),
    ]);
    expect([delivery.status, reservation].sort()).toEqual([201, 409]);
    expect(
      (await ctx.prisma.productReservation.count()) + (await ctx.prisma.shopOrder.count()),
    ).toBe(1);
  });
  it('scopes staff permissions, locations and signed-in purchases', async () => {
    const client = async (recipient: string) => {
      await ctx.http().post('/v1/client/auth/code').send({ email: recipient }).expect(202);
      const code = ctx.mail.lastTo(recipient)!.text.match(/\b\d{6}\b/)![0];
      const session = await ctx
        .http()
        .post('/v1/client/auth/verify')
        .send({ email: recipient, code, clientType: 'mobile' })
        .expect(200);
      return { Authorization: 'Bearer ' + session.body.token };
    };
    const buyer = await client(email);
    const order = await ctx
      .http()
      .post('/v1/client/locations/' + slug + '/shop/orders')
      .set(buyer)
      .send({ ...address, items: [{ productId, quantity: 1 }] })
      .expect(201);
    expect((await ctx.http().get('/v1/client/shop/orders').set(buyer)).body.orders).toHaveLength(1);
    const otherBuyer = await client('other@example.org');
    expect((await ctx.http().get('/v1/client/shop/orders').set(otherBuyer)).body.orders).toEqual(
      [],
    );
    const staff = await signUp(ctx, 'staff@example.org');
    await ctx.prisma.membership.create({
      data: {
        userId: staff.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: { locationId } },
      },
    });
    await ctx
      .http()
      .get(base + '/shop/orders')
      .set(staff.auth)
      .expect(403);
    await ctx
      .http()
      .post(base + '/shop/orders/' + order.body.id + '/status')
      .set(staff.auth)
      .send({ status: 'accepted' })
      .expect(403);
    const other = await createOrgWithLocation(ctx, staff, 'Second');
    const foreign = '/v1/organizations/' + other.orgId + '/locations/';
    await ctx
      .http()
      .get(foreign + locationId + '/shop/orders')
      .set(staff.auth)
      .expect(404);
    await ctx
      .http()
      .post(foreign + other.locationId + '/shop/orders/' + order.body.id + '/status')
      .set(staff.auth)
      .send({ status: 'accepted' })
      .expect(404);
  });
});
