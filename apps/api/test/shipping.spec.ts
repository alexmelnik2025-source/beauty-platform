import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientLogin } from './market-fixture';
import { ticketMedia } from '../src/shop/shipping.schemas';
import { publishMarket, suspendMarket } from './country-fixture';
import { ShippingMail } from '../src/shop/shipping-mail';
import { registeredResponseSchema } from '../src/common/openapi';
import { ReservationsService } from '../src/shop/reservations.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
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

it('links a guest delivery only to its verified email and expires public access independently', async () => {
  const input = await guest();
  const place = () =>
    ctx
      .http()
      .post(checkout)
      .set('accept', ticketMedia)
      .set('Idempotency-Key', 'guest-delivery')
      .send(input);
  const { body } = await place().expect(201);
  expect(body.statusToken).toMatch(/^[a-f0-9]{64}$/);
  expect(body.editToken).toBeUndefined();
  expect((await place().expect(201)).body).toEqual(body);
  const path = '/v1/public/shop/orders/' + body.statusToken;
  const status = (await ctx.http().get(path).expect(200)).body;
  expect(status).toMatchObject({ id: body.id, street: null, phone: null, email: null });
  expect(status.statusToken).toBeUndefined();
  const buyer = await clientLogin(ctx, email);
  const other = await clientLogin(ctx, 'other@example.org');
  const orders = '/v1/client/shop/orders';
  const grouped = '/v1/client/market/orders';
  await ctx.http().get(orders).expect(401);
  for (const url of [orders, grouped]) {
    expect((await ctx.http().get(url).set(other).expect(200)).body.orders).toEqual([]);
  }
  await ctx.prisma.shopOrder.update({
    where: { id: body.id },
    data: { createdAt: new Date(Date.now() - 30 * 86_400_000) },
  });
  await ctx.http().get(path).expect(404);
  const mine = (await ctx.http().get(orders).set(buyer).expect(200)).body.orders;
  expect(mine).toMatchObject([{ id: body.id, street: address.street }]);
  expect(mine[0].statusToken).toBeUndefined();
  expect((await ctx.http().get(grouped).set(buyer).expect(200)).body.orders).toMatchObject([
    { parts: [{ id: body.id }] },
  ]);
});

it('backfills legacy prices from the original order without guessing its origin', async () => {
  const migration = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261222141500_shop_order_country/migration.sql'),
    'utf8',
  );
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`CREATE TEMP TABLE shop_order(
      id int, country text, currency text, shipping_grosze int, total_grosze int
    ) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE shop_order_item(
      order_id int, unit_price_grosze int
    ) ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO shop_order VALUES (1,'LV','EUR',100,1100),(2,'PL','PLN',0,800)`;
    await tx.$executeRaw`INSERT INTO shop_order_item VALUES (2,800),(1,1000)`;
    for (const statement of migration.split(';').map((s) => s.trim())) {
      if (statement && statement !== 'BEGIN' && statement !== 'COMMIT')
        await tx.$executeRawUnsafe(statement);
    }
    expect(
      await tx.$queryRaw`SELECT country, currency, origin_country, destination_country,
        shipping_currency, shipping_grosze, total_grosze FROM shop_order ORDER BY id`,
    ).toEqual([
      {
        country: 'LV',
        currency: 'EUR',
        origin_country: null,
        destination_country: 'LV',
        shipping_currency: 'EUR',
        shipping_grosze: 100,
        total_grosze: 1100,
      },
      {
        country: 'PL',
        currency: 'PLN',
        origin_country: null,
        destination_country: 'PL',
        shipping_currency: 'PLN',
        shipping_grosze: 0,
        total_grosze: 800,
      },
    ]);
    expect(await tx.$queryRaw`SELECT * FROM shop_order_item ORDER BY order_id`).toEqual([
      { order_id: 1, unit_price_grosze: 1000, currency: 'EUR' },
      { order_id: 2, unit_price_grosze: 800, currency: 'PLN' },
    ]);
  });
});

describe('courier delivery', () => {
  it('reports stale courier prices before reserving stock and lets the guest reuse the code', async () => {
    const body = await guest(email, 2);
    const refused = await ctx
      .http()
      .post(checkout)
      .send({
        ...body,
        items: [{ productId, quantity: 2, expectedPriceGrosze: 2999 }],
        expectedShippingGrosze: 1500,
      })
      .expect(409);
    expect(refused.body.error).toMatchObject({
      code: 'PRICE_CHANGED',
      details: [
        {
          path: 'items.0.expectedPriceGrosze',
          productId,
          oldPriceGrosze: 2999,
          newPriceGrosze: 3000,
        },
        { path: 'expectedShippingGrosze', oldPriceGrosze: 1500, newPriceGrosze: 0 },
      ],
    });
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
    expect(await ctx.prisma.clientOrder.count()).toBe(0);
    expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
    const confirmed = await ctx
      .http()
      .post(checkout)
      .send({
        ...body,
        items: [{ productId, quantity: 2, expectedPriceGrosze: 3000 }],
        expectedShippingGrosze: 0,
      })
      .expect(201);
    expect(confirmed.body).toMatchObject({ totalGrosze: 6000, shippingGrosze: 0 });
  });

  it('checks both ends of a domestic delivery and keeps its EUR snapshot after market changes', async () => {
    await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
    await publishMarket(ctx, 'LT', 'EUR', 'Europe/Vilnius');
    const market = { country: 'LV', currency: 'EUR' };
    await ctx.prisma.location.update({ where: { id: locationId }, data: market });
    await ctx.prisma.product.update({ where: { id: productId }, data: market });
    const body = {
      ...(await guest()),
      ...market,
      originCountry: 'LV',
      destinationCountry: 'LV',
      shippingCurrency: 'EUR',
      city: 'Rīga',
      postalCode: 'LV-1001',
      items: [{ productId, quantity: 1, currency: 'EUR' }],
    };
    for (const field of ['country', 'originCountry', 'destinationCountry']) {
      const bad = await ctx
        .http()
        .post(checkout)
        .send({ ...body, [field]: 'LT' })
        .expect(400);
      expect(bad.body.error.details[0].path).toBe(field);
    }
    const order = (await ctx.http().post(checkout).send(body).expect(201)).body;
    const snapshot = {
      ...market,
      originCountry: 'LV',
      destinationCountry: 'LV',
      shippingCurrency: 'EUR',
      shippingGrosze: 1500,
      totalGrosze: 4500,
      items: [{ productId, unitPriceGrosze: 3000, currency: 'EUR' }],
    };
    expect(order).toMatchObject(snapshot);
    expect(
      await ctx.prisma.shopOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true },
      }),
    ).toMatchObject(snapshot);

    await ctx.prisma.countrySettings.update({
      where: { countryCode_version: { countryCode: 'LV', version: 1 } },
      data: { currency: 'USD' },
    });
    const moved = { country: 'PL', currency: 'PLN' };
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { ...moved, shippingPriceGrosze: 500 },
    });
    await ctx.prisma.product.update({
      where: { id: productId },
      data: { ...moved, priceGrosze: 100 },
    });
    await ctx.app.get(ShippingMail).flush();
    const link = ctx.mail.lastTo(email)!.text.match(/http\S+/)![0];
    const status = await ctx.http().get(new URL(link).pathname).expect(200);
    expect(status.body).toMatchObject(snapshot);
    const history = await ctx
      .http()
      .get(base + '/shop/orders')
      .set(owner.auth)
      .expect(200);
    expect(history.body.orders).toEqual([order]);
  });

  it('rejects stale order, tariff and line currencies without consuming the guest code', async () => {
    const body = await guest();
    for (const invalid of [
      { currency: 'EUR' },
      { shippingCurrency: 'EUR' },
      { items: [{ productId, quantity: 1, currency: 'EUR' }] },
    ]) {
      const result = await ctx
        .http()
        .post(checkout)
        .send({ ...body, ...invalid })
        .expect(400);
      expect(result.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
    expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
    await ctx.http().post(checkout).send(body).expect(201);
  });

  it('blocks new deliveries but preserves an existing order and its cancellation', async () => {
    const initial = await guest();
    const order = (await ctx.http().post(checkout).send(initial).expect(201)).body;
    const body = await guest();
    await suspendMarket(ctx);
    const denied = await ctx.http().post(checkout).send(body).expect(409);
    expect(denied.body.error.code).toBe('MARKET_UNAVAILABLE');
    expect(await ctx.prisma.shopOrder.count()).toBe(1);
    expect(await ctx.prisma.shopOrderCode.count()).toBe(1);
    const history = await ctx
      .http()
      .get(base + '/shop/orders')
      .set(owner.auth)
      .expect(200);
    expect(history.body.orders).toEqual([order]);
    expect((await change(order.id, { status: 'cancelled' }).expect(200)).body).toMatchObject({
      status: 'cancelled',
      country: 'PL',
      currency: 'PLN',
      totalGrosze: 4500,
    });
  });

  it('rejects unknown and incompatible product prices before accepting an order', async () => {
    const body = await guest();
    for (const data of [
      { country: null, currency: null },
      { country: 'PL', currency: 'EUR' },
    ]) {
      await ctx.prisma.product.update({ where: { id: productId }, data });
      const denied = await ctx.http().post(checkout).send(body).expect(409);
      expect(denied.body.error.code).toBe('MARKET_UNAVAILABLE');
    }
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
    expect(await ctx.prisma.productSale.count()).toBe(0);
  });

  it('fails closed for missing settings, an unknown seller country or an incompatible currency', async () => {
    const body = await guest();
    await expect(
      ctx.prisma.location.update({ where: { id: locationId }, data: { country: 'ZZ' } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    for (const country of ['LV', 'PL']) {
      await ctx.prisma.location.update({ where: { id: locationId }, data: { country } });
      if (country === 'PL') {
        await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'EUR' } });
      }
      const denied = await ctx.http().post(checkout).send(body).expect(409);
      expect(denied.body.error.code).toBe('MARKET_UNAVAILABLE');
    }
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
  });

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
  it('rejects a foreign postcode, a long street or a short phone without consuming the code', async () => {
    const body = await guest();
    for (const invalid of [
      { postalCode: 'LV-1001' },
      { street: 'a'.repeat(500) },
      { phone: '60010020' },
    ]) {
      await ctx
        .http()
        .post(checkout)
        .send({ ...body, ...invalid })
        .expect(400);
    }
    // A full Polish number needs no country code, as in a booking (I005).
    const order = await ctx
      .http()
      .post(checkout)
      .send({ ...body, phone: '600 100 200' })
      .expect(201);
    expect(order.body.phone).toBe('+48600100200');
  });

  it('ships free from zero and refuses a different address on the same checkout key', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { freeShippingFromGrosze: 0 },
    });
    const body = await guest();
    const key = crypto.randomUUID();
    const submit = (street: string) =>
      ctx
        .http()
        .post(checkout)
        .set('idempotency-key', key)
        .send({ ...body, street });
    const order = await submit(body.street).expect(201);
    expect(order.body).toMatchObject({ shippingGrosze: 0, totalGrosze: 3000 });
    expect((await submit('Polna 3').expect(422)).body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await submit(body.street).expect(201)).body).toEqual(order.body);
    expect(await ctx.prisma.shopOrder.findMany()).toMatchObject([{ street: body.street }]);
  });

  it('shows only the order number in place of an erased buyer and removes the delivery address', async () => {
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: orgId, email, name: address.name, phone: address.phone },
    });
    const input = await guest();
    const { body } = await ctx.http().post(checkout).send(input).expect(201);
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
    const list = await ctx
      .http()
      .get(base + '/shop/orders')
      .set(owner.auth)
      .expect(200);
    expect(list.body.orders).toMatchObject([
      {
        id: body.id,
        name: '#' + body.id.slice(0, 8).toUpperCase(),
        email: '',
        phone: null,
        street: null,
        postalCode: null,
        city: null,
      },
    ]);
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
    const concurrentChange = async (status: 'accepted' | 'delivered') => {
      const attempts = await Promise.all(
        Array.from({ length: 5 }, () => change(order.body.id, { status })),
      );
      expect(attempts.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    };
    await concurrentChange('accepted');
    expect(
      await ctx.prisma.shopOrderMail.count({ where: { orderId: order.body.id, recipient: email } }),
    ).toBe(1);
    await change(order.body.id, {
      status: 'shipped',
      carrier: 'dpd',
      trackingNumber: 'PL123',
    }).expect(200);
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.lastTo(email)?.text).toContain(
      'https://tracktrace.dpd.com.pl/parcelDetails?p1=PL123',
    );
    await concurrentChange('delivered');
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
  it('keeps the product linked until the open order is cancelled', async () => {
    const body = await guest(email, 2);
    const order = await ctx.http().post(checkout).send(body).expect(201);
    const url = base + '/products/' + productId.toUpperCase();
    const remove = () => ctx.http().delete(url).set(owner.auth);
    await remove().expect(409);
    await ctx
      .http()
      .post(url + '/write-off')
      .set(owner.auth)
      .send({ quantity: 1 })
      .expect(409);
    expect(
      await ctx.prisma.shopOrderItem.findMany({ where: { orderId: order.body.id } }),
    ).toMatchObject([{ productId, quantity: 2 }]);
    expect(await ctx.prisma.product.findUnique({ where: { id: productId } })).toMatchObject({
      stockQuantity: 2,
    });
    await change(order.body.id, { status: 'cancelled' }).expect(200);
    await remove().expect(204);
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
  it('keeps the guest link and language when two employees accept the same order', async () => {
    const body = await guest();
    const { id } = (
      await ctx
        .http()
        .post(checkout)
        .send({ ...body, locale: 'uk' })
        .expect(201)
    ).body;
    await ctx.app.get(ShippingMail).flush();
    const link = ctx.mail.lastTo(email)!.text.match(/http\S+/)![0];
    const staff = await signUp(ctx, 'shop@example.org');
    await ctx.prisma.membership.create({
      data: {
        userId: staff.userId,
        organizationId: orgId,
        role: 'staff',
        staffAccess: 'specialist_pro',
        permissionOverrides: { manageShop: true },
        locations: { create: { locationId } },
      },
    });
    const orders = base + '/shop/orders';
    const hidden = { email: null, phone: null, street: null, city: null, postalCode: null };
    expect((await ctx.http().get(orders).set(staff.auth).expect(200)).body.orders).toMatchObject([
      { id, ...hidden },
    ]);
    const path = orders + '/' + id.toUpperCase() + '/status';
    const race = async (status: 'accepted' | 'delivered') => {
      const attempts = await Promise.all(
        [owner, staff].map((user) => ctx.http().post(path).set(user.auth).send({ status })),
      );
      expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    };
    await race('accepted');
    const mails = await ctx.prisma.shopOrderMail.findMany({
      where: { orderId: id, recipient: email },
    });
    expect(mails).toMatchObject([
      { locale: 'uk', subject: 'Замовлення прийнято', text: expect.stringContaining(link) },
    ]);
    expect((await ctx.http().get(new URL(link).pathname).expect(200)).body).toMatchObject({
      id,
      status: 'accepted',
      ...hidden,
    });
    const shipped = await ctx
      .http()
      .post(path)
      .set(staff.auth)
      .send({ status: 'shipped', carrier: 'dpd', trackingNumber: 'PL123' })
      .expect(200);
    expect(shipped.body).toMatchObject(hidden);
    await race('delivered');
    await change(id, { status: 'accepted' }).expect(409);
    await change(id, { status: 'cancelled' }).expect(409);
    expect(
      await ctx.prisma.stockMovement.findMany({ where: { productId, kind: 'sale' } }),
    ).toMatchObject([{ change: -1, quantityAfter: 1 }]);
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
    expect(
      await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: order.body.id } }),
    ).toMatchObject({ status: 'new' });
  });
});

describe('pickup without an appointment', () => {
  let date: string;
  let buyer: { Authorization: string };
  let staffId: string;
  const tz = 'Europe/Warsaw';
  const instant = (minute: number) => new Date(zonedToInstant(date, minute, tz)).toISOString();
  const schedule = () => ctx.http().get(checkout.replace('/orders', '/pickups')).expect(200);
  const calendar = () =>
    ctx
      .http()
      .get(base + '/calendar')
      .query({ from: date, to: date })
      .set(owner.auth)
      .expect(200);
  const create = (pickupAt = instant(600), quantity = 1, key = crypto.randomUUID()) =>
    ctx
      .http()
      .post('/v1/client/locations/' + slug + '/shop/pickups')
      .set(buyer)
      .set('idempotency-key', key)
      .send({ pickupAt, items: [{ productId, quantity }] });

  beforeEach(async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { shopFulfillment: ['pickup_at_salon'] },
    });
    date = addDays(localToday(Date.now(), tz), 1);
    const service = await ctx
      .http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 1000 })
      .expect(201);
    const staff = await ctx
      .http()
      .post(base + '/staff')
      .set(owner.auth)
      .send({ displayName: 'Ola', serviceIds: [service.body.id] })
      .expect(201);
    staffId = staff.body.id;
    await ctx.prisma.workingHoursOverride.create({
      data: { staffId, date: new Date(date), startMinute: 600, endMinute: 660 },
    });
    await ctx.http().post('/v1/client/auth/code').send({ email }).expect(202);
    const code = ctx.mail.lastTo(email)!.text.match(/\b\d{6}\b/)![0];
    const session = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email, code, clientType: 'mobile' })
      .expect(200);
    buyer = { Authorization: 'Bearer ' + session.body.token };
  });

  it('delivers one localized reminder and one cancellation for concurrent expiry rounds', async () => {
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .set(buyer)
      .send({
        token: 'ExponentPushToken[BuyerPhone000001]',
        platform: 'ios',
        locale: 'en',
      })
      .expect(204);
    const { id } = (await create().expect(201)).body;
    const service = ctx.app.get(ReservationsService);
    const letters = ctx.app.get(ShippingMail);
    const round = (days: number) =>
      service.expireOverdue(new Date(zonedToInstant(addDays(date, days), 600, tz)));
    await letters.flush();
    ctx.mail.clear();
    await Promise.all([round(13), round(13)]);
    await letters.flush();
    await round(13);
    await letters.flush();
    expect(ctx.mail.allTo(email)).toHaveLength(1);
    expect(ctx.mail.lastTo(email)?.text).toContain('/v1/public/shop/orders/');
    expect(ctx.clientPush.sent).toMatchObject([
      { title: 'Pick up your order by', data: { type: 'order_pickup_reminder' } },
    ]);
    expect((await Promise.all([round(14), round(14)])).sort()).toEqual([0, 1]);
    await letters.flush();
    expect(ctx.mail.allTo(email)).toHaveLength(2);
    expect(ctx.clientPush.sent.map((p) => p.data.type)).toEqual([
      'order_pickup_reminder',
      'order_cancelled',
    ]);
    expect(ctx.clientPush.sent[1]!.body).toContain('#' + id.slice(0, 8).toUpperCase());
  });

  it('rechecks the saved country for both pickup and courier checkout', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { shopFulfillment: ['pickup_at_salon', 'shipping'] },
    });
    const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({ where: { email } });
    await ctx.prisma.clientMarket.create({ data: { personId, country: 'LV' } });
    const courier = () =>
      ctx
        .http()
        .post('/v1/client/locations/' + slug + '/shop/orders')
        .set(buyer)
        .send({ ...address, items: [{ productId, quantity: 1 }] });
    await create().expect(404);
    await courier().expect(404);
    expect(await ctx.prisma.clientOrder.count()).toBe(0);
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
    expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
    await ctx.prisma.clientMarket.update({ where: { personId }, data: { country: 'PL' } });
    await courier().expect(201);
    await create().expect(201);
  });

  it('queues one Base movement at handover, never for the hold (N66)', async () => {
    await ctx.prisma.product.update({
      where: { id: productId },
      data: { externalRef: 'base:307:9001' },
    });
    const pickup = (await create().expect(201)).body;
    expect(await ctx.prisma.baseStockOutbox.count()).toBe(0);
    const deliver = () => change(pickup.id, { status: 'delivered' });
    const results = await Promise.all([deliver(), deliver()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await ctx.prisma.baseStockOutbox.findMany({ include: { movement: true } }),
    ).toMatchObject([{ productId, movement: { change: -1, kind: 'sale' } }]);
  });

  it('rolls back pickup after a recount until a shipped order releases its hold', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { shopFulfillment: ['pickup_at_salon', 'shipping'] },
    });
    const body = await guest();
    const delivery = (await ctx.http().post(checkout).send(body).expect(201)).body;
    await change(delivery.id, { status: 'accepted' }).expect(200);
    await change(delivery.id, {
      status: 'shipped',
      carrier: 'dpd',
      trackingNumber: 'PL123',
    }).expect(200);
    const pickup = (await create().expect(201)).body;
    const held = async () =>
      (
        await ctx
          .http()
          .get(base + '/products')
          .set(owner.auth)
          .expect(200)
      ).body.reserved;
    expect(await held()).toEqual([{ productId, quantity: 2 }]);
    await ctx.prisma.product.update({ where: { id: productId }, data: { stockQuantity: 1 } });
    const denied = await change(pickup.id, { status: 'delivered' }).expect(409);
    expect(denied.body.error.code).toBe('OUT_OF_STOCK');
    expect(await held()).toEqual([{ productId, quantity: 2 }]);
    expect(
      await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: pickup.id } }),
    ).toMatchObject({
      status: 'new',
      deliveredAt: null,
    });
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(0);
    await change(delivery.id, { status: 'cancelled' }).expect(200);
    expect(await held()).toEqual([{ productId, quantity: 1 }]);
    await change(pickup.id, { status: 'delivered' }).expect(200);
    expect(await held()).toEqual([]);
    expect(await ctx.prisma.stockMovement.findMany({ where: { kind: 'sale' } })).toMatchObject([
      { change: -1, quantityAfter: 0 },
    ]);
  });

  it('checks the pickup point and rejects incompatible currency even with zero shipping', async () => {
    const body = { pickupAt: instant(600), items: [{ productId, quantity: 1 }] };
    for (const invalid of [
      { country: 'LV' },
      { destinationCountry: 'LT' },
      { currency: 'EUR' },
      { shippingCurrency: 'EUR' },
      { items: [{ productId, quantity: 1, currency: 'EUR' }] },
    ]) {
      await ctx
        .http()
        .post('/v1/client/locations/' + slug + '/shop/pickups')
        .set(buyer)
        .send({ ...body, ...invalid })
        .expect(400);
    }
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
  });

  it('rejects new pickups but allows retries, history and handover after suspension', async () => {
    const key = crypto.randomUUID();
    const order = (await create(instant(615), 1, key).expect(201)).body;
    expect(order).toMatchObject({
      country: 'PL',
      originCountry: 'PL',
      destinationCountry: 'PL',
      currency: 'PLN',
      shippingCurrency: 'PLN',
      shippingGrosze: 0,
      items: [{ productId, currency: 'PLN' }],
    });
    await suspendMarket(ctx);
    expect((await create().expect(409)).body.error.code).toBe('MARKET_UNAVAILABLE');
    expect((await create(instant(615), 1, key).expect(201)).body).toEqual(order);
    expect(
      (await ctx.http().get('/v1/client/shop/orders').set(buyer).expect(200)).body.orders,
    ).toEqual([order]);
    expect((await change(order.id, { status: 'delivered' }).expect(200)).body).toMatchObject({
      status: 'delivered',
      country: 'PL',
      currency: 'PLN',
      totalGrosze: 3000,
    });
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      {
        productId,
        quantity: 1,
        country: 'PL',
        currency: 'PLN',
        marketSource: 'order',
      },
    ]);
  });

  it('uses the accepted pickup price and currency when the salon changes markets', async () => {
    const order = (await create().expect(201)).body;
    const moved = { country: 'LV', currency: 'EUR' };
    await ctx.prisma.location.update({ where: { id: locationId }, data: moved });
    await ctx.prisma.product.update({
      where: { id: productId },
      data: { ...moved, priceGrosze: 700, purchasePriceGrosze: 400 },
    });
    await change(order.id, { status: 'delivered' }).expect(200);
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      {
        productId,
        country: 'PL',
        currency: 'PLN',
        marketSource: 'order',
        unitPriceGrosze: 3000,
        unitCostGrosze: null,
      },
    ]);
  });

  it('locks only the chosen size for pickup and snapshots its volume and price', async () => {
    const saved = await ctx
      .http()
      .post(base + '/shop/catalog/form')
      .set(owner.auth)
      .send({
        name: 'Clay',
        status: 'active',
        inSalonShop: true,
        variants: [
          { label: '50 ml', priceGrosze: 9000, stockQuantity: 5 },
          { label: '100 ml', priceGrosze: 12000, stockQuantity: 1 },
        ],
      })
      .expect(201);
    productId = saved.body.ids[1];
    const pickup = await create().expect(201);
    expect(pickup.body.items).toMatchObject([
      { productId, name: 'Clay · 100 ml', unitPriceGrosze: 12000 },
    ]);
    await create().expect(409);
    productId = saved.body.ids[0];
    expect((await create().expect(201)).body.totalGrosze).toBe(9000);
  });

  it('uses salon-local quarters, rechecks closures, time off, opening hours and lead time on submission', async () => {
    const day = (await schedule()).body.days.find((d: { date: string }) => d.date === date);
    expect(day.slots).toEqual(
      ['10:00', '10:15', '10:30', '10:45'].map((time, i) => ({
        time,
        pickupAt: instant(600 + 15 * i),
      })),
    );
    await ctx.prisma.timeBlock.create({
      data: { locationId, startAt: instant(615), endAt: instant(630) },
    });
    await ctx.prisma.timeOff.create({
      data: { staffId, startsAt: instant(630), endsAt: instant(645) },
    });
    for (const at of [
      instant(615),
      instant(630),
      instant(601),
      instant(660),
      new Date(Date.now() + 15 * 60000).toISOString(),
    ]) {
      expect((await create(at).expect(409)).body.error.code).toBe('INVALID_PICKUP_TIME');
    }
    expect(await ctx.prisma.shopOrder.count()).toBe(0);
  });

  it('allows exactly thirty minutes of lead time and rejects a slot that just became too early', async () => {
    const start = Date.parse(instant(600));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start - 30 * 60_000);
    try {
      await create().expect(201);
      clock.mockReturnValue(start - 30 * 60_000 + 1);
      expect((await create().expect(409)).body.error.code).toBe('INVALID_PICKUP_TIME');
      expect((await schedule()).body.days[0].slots[0].time).toBe('10:15');
    } finally {
      clock.mockRestore();
    }
  });

  it('offers no pickup on a day off or when the earliest arrival is exactly at closing', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(instant(630)));
    try {
      expect((await schedule()).body.days).toEqual([]);
      expect((await create(instant(660)).expect(409)).body.error.code).toBe('INVALID_PICKUP_TIME');
      clock.mockReturnValue(Date.parse(instant(540)));
      await ctx.prisma.workingHoursOverride.deleteMany({
        where: { staffId, date: new Date(date) },
      });
      expect((await schedule()).body.days).toEqual([]);
      expect((await create().expect(409)).body.error.code).toBe('INVALID_PICKUP_TIME');
      expect(await ctx.prisma.shopOrder.count()).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it('holds stock, lists the order on both sides and shows only a time in the calendar until a single handover', async () => {
    const key = crypto.randomUUID();
    const order = (await create(instant(615), 2, key).expect(201)).body;
    expect(order).toMatchObject({
      pickupAt: instant(615),
      paymentMethod: 'at_salon',
      shippingGrosze: 0,
      totalGrosze: 6000,
      street: null,
      status: 'new',
    });
    expect((await create(instant(615), 2, key).expect(201)).body.id).toBe(order.id);
    expect((await create().expect(409)).body.error.code).toBe('OUT_OF_STOCK');
    expect(
      (await ctx.http().get('/v1/client/shop/orders').set(buyer).expect(200)).body.orders,
    ).toEqual([order]);
    expect(
      (
        await ctx
          .http()
          .get(base + '/shop/orders')
          .set(owner.auth)
          .expect(200)
      ).body.orders,
    ).toEqual([order]);
    expect((await calendar()).body).toMatchObject({
      pickupTimes: [instant(615)],
      appointments: [],
      blocks: [],
    });
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect((await change(order.id, { status: 'accepted' }).expect(200)).body.status).toBe(
      'accepted',
    );
    expect((await calendar()).body.pickupTimes).toEqual([instant(615)]);
    expect((await create().expect(409)).body.error.code).toBe('OUT_OF_STOCK');
    await change(order.id, { status: 'accepted' }).expect(409);
    expect(
      await ctx.prisma.shopOrderMail.count({
        where: { orderId: order.id, recipient: email, subject: 'Gotowe do odbioru' },
      }),
    ).toBe(1);
    expect(
      (await ctx.http().get('/v1/client/shop/orders').set(buyer).expect(200)).body.orders[0].status,
    ).toBe('accepted');
    await change(order.id, { status: 'shipped', carrier: 'dpd', trackingNumber: '123' }).expect(
      409,
    );
    const results = await Promise.all([
      change(order.id, { status: 'delivered' }),
      change(order.id, { status: 'delivered' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.prisma.productSale.count()).toBe(1);
    await ctx
      .http()
      .patch('/v1/client/shop/pickups/' + order.id)
      .set(buyer)
      .send({ status: 'cancelled' })
      .expect(409);
    expect((await calendar()).body.pickupTimes).toBeUndefined();
    expect(
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity,
    ).toBe(0);
    const till = (
      await ctx
        .http()
        .get(base + '/reports/till-close')
        .query({ date: localToday(Date.now(), tz) })
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(till.otherPayments[0]).toMatchObject({ productsGrosze: 6000, totalGrosze: 6000 });
    expect(till.otherPayments[0].cashOnDeliveryGrosze).toBeUndefined();
  });

  it('limits ticket access and changes to the buyer and salon, including after readiness', async () => {
    const order = (await create().expect(201)).body;
    const url = '/v1/client/shop/pickups/' + order.id;
    const other = await createOrgWithLocation(ctx, owner, 'Second');
    const foreign =
      '/v1/organizations/' + other.orgId + '/locations/' + other.locationId + '/shop/orders';
    expect((await ctx.http().get(foreign).set(owner.auth).expect(200)).body.orders).toEqual([]);
    await ctx
      .http()
      .post(foreign + '/' + order.id + '/status')
      .set(owner.auth)
      .send({ status: 'accepted' })
      .expect(404);
    const outsider = 'other@example.org';
    await ctx.http().post('/v1/client/auth/code').send({ email: outsider }).expect(202);
    const code = ctx.mail.lastTo(outsider)!.text.match(/\b\d{6}\b/)![0];
    const session = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: outsider, code, clientType: 'mobile' })
      .expect(200);
    const auth = { Authorization: 'Bearer ' + session.body.token };
    const tickets = (user: typeof buyer) =>
      ctx
        .http()
        .get('/v1/client/shop/orders')
        .set(user)
        .set('accept', 'application/vnd.beauty.ticket+json')
        .expect(200);
    expect((await tickets(auth)).body.orders).toEqual([]);
    expect((await tickets(buyer)).body.orders[0]).toMatchObject({
      salonSlug: slug,
      salonAddress: expect.any(String),
    });
    await ctx.http().patch(url).send({ status: 'cancelled' }).expect(401);
    await ctx.http().patch(url).set(auth).send({ status: 'cancelled' }).expect(404);
    await ctx
      .http()
      .patch(url)
      .set(auth)
      .send({ pickupAt: instant(615) })
      .expect(404);
    await change(order.id, { status: 'accepted' }).expect(200);
    await ctx
      .http()
      .post(foreign + '/' + order.id + '/status')
      .set(owner.auth)
      .send({ status: 'delivered' })
      .expect(404);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject(
      {
        status: 'accepted',
        deliveredAt: null,
      },
    );
    const edit = (body: object) => ctx.http().patch(url).set(buyer).send(body);
    await edit({ status: 'delivered' }).expect(400);
    await edit({ pickupAt: instant(601) }).expect(409);
    expect((await edit({ pickupAt: instant(630) }).expect(200)).body).toMatchObject({
      status: 'accepted',
      pickupAt: instant(630),
    });
    expect((await calendar()).body.pickupTimes).toEqual([instant(630)]);
    await edit({ status: 'cancelled' }).expect(200);
    await edit({ pickupAt: instant(615) }).expect(409);
    await change(order.id, { status: 'delivered' }).expect(409);
    await create(instant(600), 2).expect(201);
  });

  it('returns the finish time of an order for every way it ends, and the picture of its product', async () => {
    const photoId = crypto.randomUUID();
    await ctx.prisma.product.update({
      where: { id: productId },
      data: { variantPhotoId: photoId, stockQuantity: 10 },
    });
    const list = async () =>
      (
        await ctx
          .http()
          .get(base + '/shop/orders')
          .set(owner.auth)
          .expect(200)
      ).body.orders as { id: string }[];
    const saved = async (id: string) => (await list()).find((o) => o.id === id);
    const items = [expect.objectContaining({ productId, photoId })];

    const handed = (await create().expect(201)).body.id;
    expect(await saved(handed)).toMatchObject({ deliveredAt: null, cancelledAt: null, items });
    const start = Date.now();
    const delivered = (await change(handed, { status: 'delivered' }).expect(200)).body;
    expect(Date.parse(delivered.deliveredAt)).toBeGreaterThanOrEqual(start);
    expect(delivered).toMatchObject({ cancelledAt: null, items });
    expect(await saved(handed)).toEqual(delivered);

    const bySalon = (await create().expect(201)).body.id;
    const cancelled = (await change(bySalon, { status: 'cancelled' }).expect(200)).body;
    expect(Date.parse(cancelled.cancelledAt)).toBeGreaterThanOrEqual(start);
    expect(cancelled.deliveredAt).toBeNull();
    expect(await saved(bySalon)).toEqual(cancelled);

    const byClient = (await create().expect(201)).body.id;
    const edit = (body: object) =>
      ctx
        .http()
        .patch('/v1/client/shop/pickups/' + byClient)
        .set(buyer)
        .send(body)
        .expect(200);
    expect((await edit({ pickupAt: instant(615) })).body.cancelledAt).toBeNull();
    const own = (await edit({ status: 'cancelled' })).body;
    expect(Date.parse(own.cancelledAt)).toBeGreaterThanOrEqual(start);
    expect(await saved(byClient)).toMatchObject({ cancelledAt: own.cancelledAt });

    const overdue = (await create().expect(201)).body.id;
    const later = new Date(Date.parse(instant(600)) + 15 * 86400000);
    expect(await ctx.app.get(ReservationsService).expireOverdue(later)).toBe(1);
    expect(await saved(overdue)).toMatchObject({
      status: 'cancelled',
      cancelledAt: later.toISOString(),
    });
    // Automatic expiry leaves the time of an earlier cancellation alone.
    expect(await saved(bySalon)).toEqual(cancelled);

    // Orders cancelled before the time was kept have none.
    await ctx.prisma.shopOrder.update({ where: { id: overdue }, data: { cancelledAt: null } });
    expect(await saved(overdue)).toMatchObject({ status: 'cancelled', cancelledAt: null });
  });

  it('keeps guest editing credentials separate from the visible order code', async () => {
    const { code, items } = await guest();
    const order = (
      await ctx
        .http()
        .post(checkout.replace('/orders', '/pickups'))
        .set('accept', 'application/vnd.beauty.ticket+json')
        .send({ email, code, items, pickupAt: instant(600) })
        .expect(201)
    ).body;
    const edit = (token: string) =>
      ctx
        .http()
        .patch('/v1/public/shop/pickups/' + order.id)
        .set('x-pickup-token', token)
        .send({ pickupAt: instant(615) });
    await edit(order.id.slice(0, 8)).expect(404);
    await edit(order.statusToken).expect(404);
    await edit(order.editToken).expect(200);
    const status = await ctx
      .http()
      .get('/v1/public/shop/orders/' + order.statusToken)
      .expect(200);
    expect(status.body).toMatchObject({ pickupAt: instant(615), email: null });
    expect(status.body).not.toHaveProperty('editToken');
    // Where to collect it, as in the client app; still nothing about the client.
    const salon = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    expect(status.body).toMatchObject({
      salonName: salon.name,
      salonAddress: [salon.addressLine, salon.postalCode, salon.city].filter(Boolean).join(', '),
      phone: null,
      street: null,
    });
    expect(registeredResponseSchema('ShippingOrder').safeParse(status.body).error).toBeUndefined();
    expect(
      (
        await ctx
          .http()
          .get(base + '/shop/orders')
          .set(owner.auth)
      ).body.orders[0],
    ).not.toHaveProperty('editToken');
    const cancel = (id: string) =>
      ctx
        .http()
        .patch('/v1/public/shop/pickups/' + id)
        .set('x-pickup-token', order.editToken)
        .send({ status: 'cancelled' });
    const other = (await create().expect(201)).body;
    await cancel(other.id).expect(404);
    await cancel(order.id.toUpperCase()).expect(200);
    const cancellation = await ctx.prisma.shopOrderMail.findFirstOrThrow({
      where: { orderId: order.id, recipient: email, subject: 'Zamówienie anulowane' },
    });
    expect(cancellation.text).toContain('/v1/public/shop/orders/' + order.statusToken);
    expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject(
      { status: 'new' },
    );
  });

  it.each([
    ['2024-03-09T10:00:00-05:00', '2024-03-10T10:00:00-04:00'],
    ['2024-11-02T10:00:00-04:00', '2024-11-03T10:00:00-05:00'],
  ])('expires pickup at the same local hour one day after %s', async (pickupAt, due) => {
    const { id } = (await create().expect(201)).body;
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { timezone: 'America/New_York', shopReservationDays: 1 },
    });
    await ctx.prisma.shopOrder.update({ where: { id }, data: { pickupAt: new Date(pickupAt) } });
    const service = ctx.app.get(ReservationsService);
    expect(await service.expireOverdue(new Date(Date.parse(due) - 1))).toBe(0);
    expect(await service.expireOverdue(new Date(due))).toBe(1);
    expect(await service.expireOverdue(new Date(due))).toBe(0);
    expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'cancelled',
      cancelledAt: new Date(due),
    });
  });

  it.each([
    ['2024-03-09T10:00:00-05:00', '2024-03-10T10:00:00-04:00'],
    ['2024-11-02T10:00:00-04:00', '2024-11-03T10:00:00-05:00'],
  ])(
    'lets the client change a pickup until the same local hour one day after %s',
    async (pickupAt, due) => {
      const { id } = (await create().expect(201)).body;
      await ctx.prisma.location.update({
        where: { id: locationId },
        data: { timezone: 'America/New_York', shopReservationDays: 1 },
      });
      await ctx.prisma.shopOrder.update({ where: { id }, data: { pickupAt: new Date(pickupAt) } });
      const cancel = () =>
        ctx
          .http()
          .patch('/v1/client/shop/pickups/' + id)
          .set(buyer)
          .send({ status: 'cancelled' });
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(due));
      try {
        expect((await cancel().expect(409)).body.error.code).toBe('INVALID_ORDER_STATUS');
        clock.mockReturnValue(Date.parse(due) - 1);
        expect((await cancel().expect(200)).body.status).toBe('cancelled');
      } finally {
        clock.mockRestore();
      }
    },
  );

  it.each([
    ['2024-03-30T10:00:00+01:00', '2024-03-31T10:00:00+02:00'],
    ['2024-10-26T10:00:00+02:00', '2024-10-27T10:00:00+01:00'],
  ])(
    'does not call a pickup ready past the local deadline after %s, but still hands it over',
    async (pickupAt, due) => {
      const ready = (await create().expect(201)).body.id;
      const waiting = (await create().expect(201)).body.id;
      await ctx.prisma.location.update({
        where: { id: locationId },
        data: { timezone: tz, shopReservationDays: 1 },
      });
      await ctx.prisma.shopOrder.updateMany({
        where: { id: { in: [ready, waiting] } },
        data: { pickupAt: new Date(pickupAt) },
      });
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(due) - 1);
      try {
        await change(ready, { status: 'accepted' }).expect(200);
        const emails = await ctx.prisma.shopOrderMail.count();
        clock.mockReturnValue(Date.parse(due));
        const results = await Promise.all([
          change(ready, { status: 'delivered' }),
          change(waiting, { status: 'accepted' }),
        ]);
        expect(results.map((r) => r.status)).toEqual([200, 409]);
        expect(await ctx.prisma.shopOrderMail.count()).toBe(emails);
        expect(await ctx.prisma.productSale.count()).toBe(1);
        expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(1);
        expect(await ctx.app.get(ReservationsService).expireOverdue(new Date(due))).toBe(1);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('requires a verified email for guests, releases cancelled and overdue pickups and allows simultaneous arrivals', async () => {
    const body = await guest();
    const path = checkout.replace('/orders', '/pickups');
    const pickup = { email, code: body.code, items: body.items, pickupAt: instant(600) };
    await ctx
      .http()
      .post(path)
      .send({ ...pickup, code: undefined })
      .expect(400);
    const order = (await ctx.http().post(path).send(pickup).expect(201)).body;
    await ctx.http().post(path).send(pickup).expect(400);
    expect((await ctx.http().get('/v1/client/shop/orders').set(buyer)).body.orders[0].id).toBe(
      order.id,
    );
    await create().expect(201);
    await change(order.id, { status: 'cancelled' }).expect(200);
    const ready = await create().expect(201);
    await change(ready.body.id, { status: 'accepted' }).expect(200);
    const later = new Date(Date.parse(instant(600)) + 15 * 86400000);
    expect(await ctx.app.get(ReservationsService).expireOverdue(later)).toBe(2);
    await create(instant(600), 2).expect(201);
  });
});

it('names the salon of a courier order by its link, never the client’s address', async () => {
  const input = await guest();
  await ctx.http().post(checkout).send(input).expect(201);
  const mail = await ctx.prisma.shopOrderMail.findFirstOrThrow({ where: { recipient: email } });
  const path = /\/v1\/public\/shop\/orders\/\S+/.exec(mail.text)![0];
  const { body } = await ctx.http().get(path).expect(200);
  const salon = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  expect(body).toMatchObject({ salonName: salon.name, street: null, city: null, email: null });
  expect(body).not.toHaveProperty('salonAddress');
});

it('rejects a pending checkout while paused and keeps earlier orders actionable', async () => {
  const initial = await guest();
  const order = await ctx.http().post(checkout).send(initial).expect(201);
  const pending = await guest('second@example.org');
  const pause = (shopPaused: boolean) =>
    ctx.prisma.location.update({ where: { id: locationId }, data: { shopPaused } });
  await pause(true);
  await ctx.http().post(checkout).send(pending).expect(404);
  expect(await ctx.prisma.shopOrder.count({ where: { locationId } })).toBe(1);
  await change(order.body.id, { status: 'accepted' }).expect(200);
  await pause(false);
  await ctx.http().post(checkout).send(pending).expect(201);
});

it('reminds the courier seller once and releases only unaccepted holds at the local deadline', async () => {
  const order = async () => {
    const input = await guest();
    return (await ctx.http().post(checkout).send(input).expect(201)).body;
  };
  const first = await order();
  const second = await order();
  await change(second.id, { status: 'accepted' }).expect(200);
  const service = ctx.app.get(ReservationsService);
  const createdAt = new Date(Date.now() - 2 * 86_400_000);
  await ctx.prisma.shopOrder.updateMany({ data: { createdAt } });
  const remind = () => service.expireOverdue(new Date(createdAt.getTime() + 86_400_000));
  expect(await Promise.all([remind(), remind()])).toEqual([0, 0]);
  const notices = () => ctx.prisma.shopOrderMail.findMany({ where: { notice: 'courier' } });
  expect(await notices()).toMatchObject([{ orderId: first.id, recipient: 'orders@example.org' }]);
  await ctx.app.get(ShippingMail).flush();
  await remind();
  expect(await notices()).toEqual([]);
  expect(ctx.mail.lastTo('orders@example.org')?.subject).toBe(
    'Zamówienie kurierskie czeka na przyjęcie',
  );
  const held = async () => (await service.heldByProduct([productId])).get(productId);
  expect(await held()).toBe(2);
  const expire = () => service.expireOverdue(new Date(createdAt.getTime() + 15 * 86_400_000));
  expect((await Promise.all([expire(), expire()])).sort()).toEqual([0, 1]);
  expect(await held()).toBe(1);
  expect(await ctx.prisma.shopOrder.findUnique({ where: { id: second.id } })).toMatchObject({
    status: 'accepted',
  });
  expect(await ctx.prisma.shopOrderMail.findMany()).toMatchObject([
    { orderId: first.id, recipient: email, notice: 'cancelled' },
  ]);
  expect(await ctx.prisma.productSale.count()).toBe(0);
  await change(first.id, { status: 'accepted' }).expect(409);
});

it('passes a full page of still waiting orders to cancel an older courier order', async () => {
  const waiting = Array.from({ length: 101 }, (_, index) => ({
    id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
    locationId,
    name: 'Test',
    email,
    tokenHash: 'page-' + index,
    shippingGrosze: 0,
    totalGrosze: 100,
    currency: 'PLN',
    locale: 'pl' as const,
    createdAt: new Date(Date.now() - (index === 100 ? 20 * 86_400_000 : 60_000)),
  }));
  await ctx.prisma.shopOrder.createMany({ data: waiting });
  expect(await ctx.app.get(ReservationsService).expireOverdue()).toBe(1);
  expect(await ctx.prisma.shopOrderMail.findMany()).toMatchObject([
    { orderId: waiting[100]!.id, notice: 'cancelled' },
  ]);
});
