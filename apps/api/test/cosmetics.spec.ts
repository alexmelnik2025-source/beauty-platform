import { randomUUID } from 'node:crypto';
import { dossier } from './cosmetics-fixture';
import { afterAll, beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest';
import { generateToken, hashToken } from '../src/common/crypto';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import type { RequestTiming } from '../src/common/request-timing';
import { publishMarket, suspendMarket } from './country-fixture';
import { reconcileLot } from '../src/shop/stock-lots';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { clientLogin, createOffer, openSalon, pickupSlots } from './market-fixture';
import { verifiedSeller } from './seller-fixture';

let ctx: TestContext;
const timings: RequestTiming[] = [];
let owner: SignedInUser, admin: SignedInUser;
let locationId: string, sellerId: string, productId: string, variantId: string, lotId: string;
let marketOfferId: string;
let base: string, checkout: string, path: string;

const submit = (batch = lotId, version = 0, fields: object = {}) =>
  ctx
    .http()
    .post(path)
    .set(owner.auth)
    .send({ country: 'PL', lotId: batch, version, dossier: { ...dossier, ...fields } });
const decision = () => ({
  version: 1,
  status: 'approved',
  labelChecked: true,
  validUntil: new Date(Date.now() + 3600000).toISOString(),
});
async function approve(batch = lotId) {
  const { body } = await submit(batch).expect(201);
  const review = await ctx
    .http()
    .patch('/v1/admin/cosmetics/' + body.id)
    .set(admin.auth)
    .send(decision())
    .expect(200);
  expect(review.body).toMatchObject({ status: 'approved', version: 2, labelChecked: true });
  return body.id as string;
}
async function expire(id: string) {
  await ctx.prisma.cosmeticCompliance.update({
    where: { id },
    data: {
      reviewedAt: new Date(Date.now() - 60000),
      validUntil: new Date(Date.now() - 1000),
    },
  });
}
async function batch(code: string, quantity: number) {
  const lot = await ctx.prisma.lot.create({
    data: { variantId, code, manufacturer: 'Lab', paoMonths: 6 },
  });
  await reconcileLot(
    ctx.prisma,
    { warehouseId: locationId, sellerId, productId },
    lot.id,
    quantity,
  );
  return lot.id;
}
async function guest(quantity = 1, ref = marketOfferId) {
  const email = 'client@example.org';
  await ctx
    .http()
    .post(checkout + '/code')
    .send({ email })
    .expect(202);
  return {
    name: 'Anna',
    phone: '+48600100200',
    street: 'Polna 2',
    postalCode: '00-001',
    city: 'Warszawa',
    country: 'PL',
    locale: 'pl',
    email,
    code: ctx.mail.lastTo(email)?.text.match(/\b\d{6}\b/)?.[0],
    items: [{ productId: ref, quantity }],
  };
}
const place = (input: Awaited<ReturnType<typeof guest>>) => ctx.http().post(checkout).send(input);
const change = (id: string, data: object) =>
  ctx
    .http()
    .post(base + '/shop/orders/' + id + '/status')
    .set(owner.auth)
    .send(data);
const ship = { status: 'shipped', carrier: 'dpd', trackingNumber: 'ABC123' };

beforeAll(async () => {
  ctx = await createTestApp({ timing: (t) => timings.push(t) });
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  const salon = await createOrgWithLocation(ctx, owner, 'Salon');
  locationId = salon.locationId;
  base = '/v1/organizations/' + salon.orgId + '/locations/' + locationId;
  checkout = '/v1/public/locations/' + salon.slug + '/shop/orders';
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: {
      ...LEGAL_TEXTS,
      onlineBookingEnabled: true,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      email: 'orders@example.org',
    },
  });
  sellerId = (await verifiedSeller(ctx, locationId, owner.userId)).id;
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Mask', category: 'hair_care' },
  });
  productId = (
    await ctx
      .http()
      .post(base + '/products')
      .set(owner.auth)
      .send({
        name: 'Mask',
        catalogProductId: card.id,
        priceGrosze: 2500,
        stockQuantity: 5,
        inSalonShop: true,
        inMarketplace: true,
      })
      .expect(201)
  ).body.id;
  variantId = (
    await ctx.prisma.sellerOffer.findUniqueOrThrow({ where: { legacyProductId: productId } })
  ).variantId!;
  const { body } = await ctx
    .http()
    .get('/v1/public/locations/' + salon.slug + '/products')
    .expect(200);
  marketOfferId = body.products[0].marketOfferId;
  expect(marketOfferId).toBeTruthy();
  expect(marketOfferId).not.toBe(productId);
  path =
    '/v1/organizations/' +
    salon.orgId +
    '/sellers/' +
    sellerId +
    '/offers/' +
    productId +
    '/compliance';
});

const settings = { countryCode_version: { countryCode: 'PL', version: 1 } };
async function enableChecks() {
  await ctx.prisma.countrySettings.update({
    where: settings,
    data: { requireMarketCosmetics: true },
  });
  onTestFinished(async () => {
    await ctx.prisma.countrySettings.update({
      where: settings,
      data: { requireMarketCosmetics: false },
    });
  });
}

async function makeVisit() {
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
  const end = new Date(Date.now() + 86400000);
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
  const token = generateToken();
  await ctx.prisma.appointmentAccessToken.create({
    data: { appointmentId: visit.id, tokenHash: hashToken(token), expiresAt: end },
  });
  const day = addDays(localToday(Date.now(), 'Europe/Warsaw'), 1);
  await ctx.prisma.workingHoursOverride.create({
    data: { staffId: staff.body.id, date: new Date(day), startMinute: 600, endMinute: 660 },
  });
  return {
    visit,
    token,
    url: base + '/appointments/' + visit.id,
    pickupAt: new Date(zonedToInstant(day, 600, 'Europe/Warsaw')).toISOString(),
  };
}

const holds = () => ctx.prisma.$queryRaw`
  SELECT source, quantity FROM stock_hold WHERE product_id = ${productId}::uuid ORDER BY source`;

async function checkSales(stock: number | null, sold: number) {
  expect(
    await ctx.prisma.productSale.count({ where: { productId, stockTaken: stock !== null } }),
  ).toBe(sold);
  expect(await ctx.prisma.stockMovement.count({ where: { productId, kind: 'sale' } })).toBe(
    stock === null ? 0 : sold,
  );
  expect(
    (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity,
  ).toBe(stock === null ? null : stock - sold);
  expect(await ctx.prisma.lotAllocation.count()).toBe(0);
}

const scenarios = [
  { enabled: false, stock: 4 },
  { enabled: false, stock: null },
  { enabled: true, stock: 4 },
  { enabled: true, stock: null },
];

async function prepareStock(enabled: boolean, stock: number | null) {
  expect(
    (await ctx.prisma.countrySettings.findUniqueOrThrow({ where: settings }))
      .requireMarketCosmetics,
  ).toBe(false);
  if (enabled) await enableChecks();
  await ctx.prisma.product.update({ where: { id: productId }, data: { stockQuantity: stock } });
}

it.each(scenarios)(
  'allows the till, visit and used products without a dossier or LOT (Market checks $enabled, stock $stock)',
  async ({ enabled, stock }) => {
    await prepareStock(enabled, stock);
    const { visit, token, url } = await makeVisit();
    const publicVisit = '/v1/public/appointments/' + token + '/products';
    await ctx.http().post(publicVisit).send({ productId }).expect(200);
    expect(await holds()).toEqual([{ source: 'visit', quantity: 1 }]);
    await ctx
      .http()
      .put(url + '/used-products/' + productId)
      .set(owner.auth)
      .send({ used: true })
      .expect(200);
    await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
    await ctx
      .http()
      .post(publicVisit + '/pickup')
      .send({ productId })
      .expect(200);
    const reservations = await ctx.prisma.productReservation.findMany({ where: { productId } });
    expect(reservations).toHaveLength(2);
    for (const reservation of reservations) {
      await ctx
        .http()
        .post(url + '/reservations/' + reservation.id + '/hand-over')
        .set(owner.auth)
        .expect(200);
    }
    await ctx
      .http()
      .post(url + '/products')
      .set(owner.auth)
      .send({ productId, quantity: 1 })
      .expect(201);
    expect(await holds()).toEqual([]);

    await checkSales(stock, 3);
  },
);

it.each(scenarios)(
  'checks only Market pickup and courier orders for the same card (Market checks $enabled, stock $stock)',
  async ({ enabled, stock }) => {
    await prepareStock(enabled, stock);
    const { pickupAt } = await makeVisit();
    for (const source of ['salon', 'market']) {
      for (const pickup of [true, false]) {
        const request = await guest(1, source === 'salon' ? productId : marketOfferId);
        const { email, code, items } = request;
        const response = pickup
          ? await ctx
              .http()
              .post(checkout.replace('/orders', '/pickups'))
              .send({ email, code, items, pickupAt })
          : await place(request);
        if (enabled && source === 'market') {
          expect(response.status).toBe(409);
          expect(response.body.error.code).toBe('COMPLIANCE_REQUIRED');
          expect(await holds()).toEqual([]);
          continue;
        }
        expect(response.status).toBe(201);
        const id = response.body.id;
        expect(response.body.items[0].productId).toBe(productId);
        expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
          source,
        });
        expect(await holds()).toEqual([{ source: 'order', quantity: 1 }]);
        await change(id, { status: 'accepted' }).expect(200);
        if (!pickup) {
          await change(id, ship).expect(200);
          expect(await holds()).toEqual([{ source: 'order', quantity: 1 }]);
        }
        await change(id, { status: 'delivered' }).expect(200);
        expect(await holds()).toEqual([]);
      }
    }
    await checkSales(stock, enabled ? 2 : 4);
  },
);

it('keeps Market checks independent by country, including an order already in transit', async () => {
  await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
  const order = (await place(await guest()).expect(201)).body;
  await change(order.id, { status: 'accepted' }).expect(200);
  await change(order.id, ship).expect(200);
  await enableChecks();
  await change(order.id, { status: 'delivered' }).expect(200);
  const local = { country: 'LV', currency: 'EUR' };
  await ctx.prisma.location.update({ where: { id: locationId }, data: local });
  await ctx.prisma.product.update({ where: { id: productId }, data: local });
  await ctx.prisma.sellerCountry.create({ data: { sellerId, countryCode: 'LV' } });
  const result = await place({ ...(await guest()), country: 'LV', postalCode: 'LV-1001' }).expect(
    201,
  );
  expect(
    await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: result.body.id } }),
  ).toMatchObject({ source: 'market', country: 'LV' });
});

it('rejects forged sources and mixed references, and uses the stored channel at dispatch', async () => {
  const request = await guest();
  await ctx
    .http()
    .post(checkout)
    .send({ ...request, source: 'salon' })
    .expect(400);
  await ctx
    .http()
    .post(checkout)
    .send({ ...request, items: [...request.items, { productId, quantity: 1 }] })
    .expect(404);
  const market = (await place(request).expect(201)).body;
  const salon = (await place(await guest(1, productId)).expect(201)).body;
  await enableChecks();
  await ctx.prisma.product.update({ where: { id: productId }, data: { inMarketplace: false } });
  await place(await guest()).expect(404);
  for (const order of [market, salon]) await change(order.id, { status: 'accepted' }).expect(200);
  expect((await change(market.id, ship).expect(409)).body.error.code).toBe('COMPLIANCE_REQUIRED');
  await change(salon.id, ship).expect(200);
  await change(salon.id, { status: 'delivered' }).expect(200);
  expect(await holds()).toEqual([{ source: 'order', quantity: 1 }]);
  await change(market.id, { status: 'cancelled' }).expect(200);
  expect(await holds()).toEqual([]);
});

it('rechecks the allocated Market LOT at pickup and leaves the salon pickup unrestricted', async () => {
  await enableChecks();
  lotId = await batch('A', 2);
  const approval = await approve();
  const { pickupAt } = await makeVisit();
  const pickup = async (ref: string) => {
    const { email, code, items } = await guest(1, ref);
    return (
      await ctx
        .http()
        .post(checkout.replace('/orders', '/pickups'))
        .send({ email, code, items, pickupAt })
        .expect(201)
    ).body.id;
  };
  const market = await pickup(marketOfferId);
  const salon = await pickup(productId);
  expect(await ctx.prisma.lotAllocation.count()).toBe(1);
  await expire(approval);
  expect((await change(market, { status: 'delivered' }).expect(409)).body.error.code).toBe(
    'COMPLIANCE_REQUIRED',
  );
  await change(salon, { status: 'delivered' }).expect(200);
  expect(await holds()).toEqual([{ source: 'order', quantity: 1 }]);
});

it('requires local information and evidence, independent physical inspection and the current submission', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  for (const fields of [
    { mandatory: { ...dossier.mandatory, language: 'en' } },
    { mandatory: { ...dossier.mandatory, warnings: ' ' } },
    { packagingLanguages: ['en'] },
    { physicalLabelEvidence: '' },
    { cpnp: { applicable: true } },
    { status: 'approved' },
  ])
    await submit(lotId, 0, fields).expect(400);
  const { body } = await submit().expect(201);
  expect(body).toMatchObject({
    status: 'pending',
    manufacturer: 'Lab',
    lotCode: 'A',
    paoMonths: 6,
    dossier,
  });
  const route = '/v1/admin/cosmetics/' + body.id;
  await ctx.http().get(route).expect(401);
  await ctx.http().patch(route).send(decision()).expect(401);
  await ctx.http().get(route).set(owner.auth).expect(404);
  expect((await ctx.http().get(route).set(admin.auth).expect(200)).body).toMatchObject({
    id: body.id,
    status: 'pending',
  });
  await ctx.http().patch(route).set(owner.auth).send(decision()).expect(404);
  await ctx
    .http()
    .patch(route)
    .set(admin.auth)
    .send({ ...decision(), labelChecked: false })
    .expect(400);
  await ctx.http().patch(route).set(admin.auth).send(decision()).expect(200);
  await submit(lotId, 2, { formulaVersion: '3' }).expect(201);
  await ctx.http().patch(route).set(admin.auth).send(decision()).expect(409);
  expect(
    (
      await ctx
        .http()
        .get(path + '/' + body.id)
        .set(owner.auth)
        .expect(200)
    ).body,
  ).toMatchObject({ version: 3, status: 'pending', labelChecked: false, validUntil: null });
  await place(await guest()).expect(409);
});

it('does not disclose the dossier to another seller or expose evidence on the public card', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  const id = await approve();
  const other = await signUp(ctx, 'other@example.org');
  const salon = await createOrgWithLocation(ctx, other, 'Other');
  const shop = await verifiedSeller(ctx, salon.locationId, other.userId);
  const otherPath =
    '/v1/organizations/' +
    salon.orgId +
    '/sellers/' +
    shop.id +
    '/offers/' +
    productId +
    '/compliance';
  for (const url of [path, otherPath])
    await ctx
      .http()
      .get(url + '/' + id)
      .set(other.auth)
      .expect(404);
  await ctx
    .http()
    .post(otherPath)
    .set(other.auth)
    .send({ country: 'PL', lotId, version: 0, dossier })
    .expect(404);
  const card = await ctx.http().get('/v1/public/shop/products').expect(200);
  expect(card.text).toContain(productId);
  expect(card.text).not.toContain(dossier.physicalLabelEvidence);
});

it('only holds approved quantities and rechecks the exact LOT before dispatch even if another is valid', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  const second = await batch('B', 2);
  const request = await guest();
  await ctx.http().post(checkout).send(request).expect(409);
  const id = await approve();
  await ctx
    .http()
    .post(checkout)
    .send({ ...request, items: [{ productId: marketOfferId, quantity: 3 }] })
    .expect(409);
  const order = (await ctx.http().post(checkout).send(request).expect(201)).body;
  await change(order.id, { status: 'accepted' }).expect(200);
  await expire(id);
  expect(
    (
      await ctx
        .http()
        .get(path + '/' + id)
        .set(owner.auth)
        .expect(200)
    ).body.status,
  ).toBe('expired');
  await place(await guest()).expect(409);
  await approve(second);
  await change(order.id, ship).expect(409);
  expect(await ctx.prisma.shopOrder.findUnique({ where: { id: order.id } })).toMatchObject({
    status: 'accepted',
    trackingNumber: null,
  });
  expect(await ctx.prisma.productSale.count()).toBe(0);
  await change(order.id, { status: 'cancelled' }).expect(200);
});

it('dispatches approved pieces once and leaves other LOTs and pending stock intact', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  const second = await batch('B', 2);
  await approve();
  const order = (await place(await guest()).expect(201)).body;
  await change(order.id, { status: 'accepted' }).expect(200);
  await change(order.id, ship).expect(200);
  await change(order.id, { status: 'delivered' }).expect(200);
  const balances = await ctx.prisma.stockBalance.findMany({ where: { productId } });
  expect(Object.fromEntries(balances.map((b) => [b.lotId, b.quantity]))).toEqual({
    [lotId]: 1,
    [second]: 2,
    null: 1,
  });
  await place(await guest(2)).expect(409);
});

it('requires a new decision when another version of the same market takes effect', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  await approve();
  await suspendMarket(ctx);
  await ctx.prisma.countrySettings.update({
    where: { countryCode_version: { countryCode: 'PL', version: 2 } },
    data: { marketEnabled: true },
  });
  const result = await place(await guest()).expect(409);
  expect(result.body.error.code).toBe('COMPLIANCE_REQUIRED');
});

async function productPage() {
  const { catalogProductId } = await ctx.prisma.productVariant.findUniqueOrThrow({
    where: { id: variantId },
  });
  return (
    await ctx
      .http()
      .get('/v1/public/shop/products/' + catalogProductId)
      .expect(200)
  ).body;
}

it('publishes only the reviewed consumer fields on the Market detail while the approval is current', async () => {
  lotId = await batch('Card', 2);
  const label = async () => (await productPage()).offers[0].cosmeticLabel;
  expect(await label()).toBeUndefined();
  const { body } = await submit(lotId, 0, {
    mandatory: { ...dossier.mandatory, nominalContent: '35 g' },
  }).expect(201);
  expect(await label()).toBeUndefined();
  await ctx
    .http()
    .patch('/v1/admin/cosmetics/' + body.id)
    .set(admin.auth)
    .send(decision())
    .expect(200);
  expect(await label()).toEqual({
    inci: dossier.inci,
    warnings: dossier.mandatory.warnings,
    instructions: dossier.mandatory.instructions,
    manufacturer: 'Lab',
    responsiblePersonEU: dossier.responsiblePersonEU,
    per100: { unit: 'g', priceGrosze: 7143 },
  });
  const list = await ctx.http().get('/v1/public/shop/products').expect(200);
  expect(list.body.products[0].offers[0]).not.toHaveProperty('cosmeticLabel');
  await expire(body.id);
  expect(await label()).toBeUndefined();
});

it('does not guess net contents from a size or keep the label of a recalled LOT', async () => {
  await ctx.prisma.product.update({ where: { id: productId }, data: { variantLabel: '100 ml' } });
  variantId = (
    await ctx.prisma.sellerOffer.findUniqueOrThrow({ where: { legacyProductId: productId } })
  ).variantId!;
  lotId = await batch('No size', 1);
  const { body } = await submit(lotId, 0, {
    mandatory: { ...dossier.mandatory, nominalContent: '1 szt.' },
  }).expect(201);
  await ctx
    .http()
    .patch('/v1/admin/cosmetics/' + body.id)
    .set(admin.auth)
    .send(decision())
    .expect(200);
  const offer = (await productPage()).offers[0];
  expect(offer.cosmeticLabel.inci).toBe(dossier.inci);
  expect(offer.cosmeticLabel).not.toHaveProperty('per100');
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { recalledAt: new Date() } });
  expect((await productPage()).offers[0]).not.toHaveProperty('cosmeticLabel');
});

it('does not lend the approval to a second offer of the same variant and LOT', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  await approve();
  const other = await signUp(ctx, 'another@example.org');
  const salon = await createOrgWithLocation(ctx, other, 'Second');
  const seller = await verifiedSeller(ctx, salon.locationId, other.userId);
  const { catalogProductId } = await ctx.prisma.productVariant.findUniqueOrThrow({
    where: { id: variantId },
  });
  const product = await ctx.prisma.product.create({
    data: {
      locationId: salon.locationId,
      name: 'Mask',
      catalogProductId,
      priceGrosze: 2500,
      stockQuantity: 2,
      inSalonShop: true,
      inMarketplace: true,
      country: 'PL',
      currency: 'PLN',
    },
  });
  await reconcileLot(
    ctx.prisma,
    { productId: product.id, warehouseId: salon.locationId, sellerId: seller.id },
    lotId,
    2,
  );
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: {
      ...LEGAL_TEXTS,
      onlineBookingEnabled: true,
      shopFulfillment: ['shipping'],
      email: 'second@example.org',
    },
  });
  const page = await productPage();
  expect(page.offers).toHaveLength(2);
  expect(
    page.offers.find((o: { productId: string }) => o.productId === productId).cosmeticLabel.inci,
  ).toBe(dossier.inci);
  expect(
    page.offers.find((o: { productId: string }) => o.productId === product.id),
  ).not.toHaveProperty('cosmeticLabel');
  checkout = '/v1/public/locations/' + salon.slug + '/shop/orders';
  productId = product.id;
  marketOfferId = product.marketOfferId;
  const result = await place(await guest()).expect(409);
  expect(result.body.error.code).toBe('COMPLIANCE_REQUIRED');
});

it('rejects a corrected EAN and a recalled or expired LOT', async () => {
  lotId = await batch('A', 2);
  await enableChecks();
  const id = await approve();
  const status = async () =>
    (
      await ctx
        .http()
        .get(path + '/' + id)
        .set(owner.auth)
        .expect(200)
    ).body.status;
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { recalledAt: new Date() } });
  expect(await status()).toBe('invalid');
  await ctx.prisma.lot.update({
    where: { id: lotId },
    data: { recalledAt: null, expiresOn: new Date('2020-01-01') },
  });
  expect(await status()).toBe('invalid');
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { expiresOn: null } });
  await ctx.prisma.product.update({ where: { id: productId }, data: { barcode: '0859104005020' } });
  expect(await status()).toBe('invalid');
  await place(await guest()).expect(409);
});

it('requires fresh review of a corrected label and allocates by the offer expiry', async () => {
  await enableChecks();
  // The earlier ID has only PAO. The later ID's local date must take priority.
  const second = await batch('B', 2);
  lotId = await batch('A', 2);
  const approval = await approve();
  const stock = base + '/shop/stock/products/' + productId;
  const correct = async (expiresOn: string) => {
    const { body } = await ctx.http().get(stock).set(owner.auth).expect(200);
    return ctx
      .http()
      .patch(stock)
      .set(owner.auth)
      .send({
        version: body.version,
        action: 'label',
        lotId,
        expiresOn,
        paoMonths: null,
      })
      .expect(200);
  };
  await correct('2001-01-01');
  const read = async () =>
    (
      await ctx
        .http()
        .get(path + '/' + approval)
        .set(owner.auth)
        .expect(200)
    ).body;
  expect(await read()).toMatchObject({
    status: 'invalid',
    expiresOn: '2001-01-01',
    paoMonths: null,
    labelChecked: false,
    version: 3,
  });
  await submit(lotId, 3).expect(409);
  await correct('2099-12-31');
  expect(await read()).toMatchObject({ status: 'pending', expiresOn: '2099-12-31', version: 4 });
  await place(await guest()).expect(409);
  await ctx
    .http()
    .patch('/v1/admin/cosmetics/' + approval)
    .set(admin.auth)
    .send({ ...decision(), version: 4 })
    .expect(200);
  await approve(second);
  await place(await guest()).expect(201);
  expect(await ctx.prisma.lotAllocation.findMany()).toMatchObject([
    { complianceId: approval, quantity: 1 },
  ]);
});

it('returns the remaining pieces to review after a till sale without a LOT', async () => {
  const lots = [await batch('A', 2), await batch('B', 2)];
  const { visit, url } = await makeVisit();
  await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
  await ctx
    .http()
    .post(url + '/products')
    .set(owner.auth)
    .send({ productId, quantity: 1 })
    .expect(201);
  await checkSales(5, 1);
  const stock = await ctx
    .http()
    .get(base + '/shop/stock/products/' + productId)
    .set(owner.auth)
    .expect(200);
  expect(stock.body).toMatchObject({ stockQuantity: 4, pending: 4, lots: [] });
  expect(await ctx.prisma.lot.count({ where: { id: { in: lots } } })).toBe(2);
  expect(
    await ctx.prisma.lotMovement.count({
      where: { productId, lotId: { in: lots }, quantityAfter: null },
    }),
  ).toBe(2);
  const sale = await ctx.prisma.productSale.findFirstOrThrow({ where: { productId } });
  await ctx
    .http()
    .delete(url + '/products/' + sale.id)
    .set(owner.auth)
    .expect(200);
  const returned = await ctx
    .http()
    .get(base + '/shop/stock/products/' + productId)
    .set(owner.auth)
    .expect(200);
  expect(returned.body).toMatchObject({ stockQuantity: 5, pending: 5, lots: [] });
});

it('the Market basket counts only approved LOTs and follows their expiry (A19L)', async () => {
  const email = 'basket@example.org';
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b\d{6}\b/)?.[0];
  const { body: session } = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  const client = { Authorization: 'Bearer ' + session.token };
  const url = '/v1/client/market/basket';
  const set = (quantity: number, revision: number) =>
    ctx
      .http()
      .put(url + '/items/' + marketOfferId)
      .set(client)
      .send({ quantity, revision });
  await enableChecks();
  lotId = await batch('L1', 2);
  await set(1, 0).expect(404);
  const id = await approve();
  const basket = await set(2, 0).expect(200);
  expect(basket.body.totalGrosze).toBe(5000);
  // Five pieces are on the shelf, but only two belong to the approved LOT.
  const refused = await set(3, 1).expect(409);
  expect(refused.body.error.code).toBe('OUT_OF_STOCK');
  await expire(id);
  const { body } = await ctx.http().get(url).set(client).expect(200);
  expect(body).toMatchObject({ totalGrosze: 0, unavailable: [{ reason: 'not_offered' }] });
  expect(body.calculation.version).not.toBe(basket.body.calculation.version);
  expect(await holds()).toEqual([]);
});

it('an order from the Market basket takes approved LOTs and rechecks them (A21)', async () => {
  const email = 'order@example.org';
  const client = await clientLogin(ctx, email);
  const url = '/v1/client/market/basket';
  await enableChecks();
  lotId = await batch('L1', 2);
  const id = await approve();
  const { pickupAt } = await makeVisit();
  const { slug } = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  const send = (method: 'put' | 'post', path: string, body: object) =>
    ctx.http()[method](path).set(client).send(body);
  await send('put', url + '/items/' + marketOfferId, { quantity: 2, revision: 0 }).expect(200);
  await send('put', url + '/pickups/' + slug, { pickupAt, revision: 1 }).expect(200);
  const agree = async () => {
    const { version } = (await ctx.http().get(url).set(client).expect(200)).body.calculation;
    await send('post', url + '/confirm', { version }).expect(200);
    return version as string;
  };
  const order = (version: string) =>
    send('post', '/v1/client/market/orders', { version }).set('Idempotency-Key', randomUUID());
  const extend = () =>
    ctx.prisma.cosmeticCompliance.update({
      where: { id },
      data: { validUntil: new Date(Date.now() + 86400000) },
    });

  // The permission ends between the confirmation and the order.
  const stale = await agree();
  await expire(id);
  const refused = await order(stale).expect(409);
  expect(refused.body).toMatchObject({
    error: { code: 'BASKET_CHANGED' },
    basket: { parts: [], unavailable: [{ reason: 'not_offered' }] },
  });
  expect(await holds()).toEqual([]);
  await extend();

  const { body } = await order(await agree()).expect(201);
  expect(await holds()).toEqual([{ source: 'order', quantity: 2 }]);
  expect(await ctx.prisma.lotAllocation.findMany()).toMatchObject([
    { complianceId: id, quantity: 2 },
  ]);
  const [part] = body.order.parts;
  // The permission is checked again when the part is handed over (A22).
  await expire(id);
  const blocked = await change(part.id, { status: 'delivered' }).expect(409);
  expect(blocked.body.error.code).toBe('COMPLIANCE_REQUIRED');
  expect(await ctx.prisma.productSale.count()).toBe(0);
  expect(await holds()).toEqual([{ source: 'order', quantity: 2 }]);
  await extend();
  await change(part.id, { status: 'delivered' }).expect(200);
  expect(await ctx.prisma.productSale.count()).toBe(1);
  const lot = await ctx.prisma.stockBalance.findFirst({ where: { productId, lotId } });
  expect(lot).toBeNull();
});

it('a cancelled part gives back its own LOT pieces, not those of the same LOT elsewhere (A22)', async () => {
  await enableChecks();
  lotId = await batch('L1', 2);
  const approval = await approve();
  const { pickupAt } = await makeVisit();
  const first = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  // Another salon sells the same LOT with its own permission.
  const second = await openSalon(ctx, await signUp(ctx, 'another@example.org'), 'Second');
  const { catalogProductId } = await ctx.prisma.product.findUniqueOrThrow({
    where: { id: productId },
  });
  const twin = await ctx.prisma.product.create({
    data: {
      locationId: second.locationId,
      name: 'Mask',
      catalogProductId,
      priceGrosze: 2600,
      stockQuantity: 2,
      inSalonShop: true,
      inMarketplace: true,
      country: 'PL',
      currency: 'PLN',
    },
  });
  await reconcileLot(
    ctx.prisma,
    { productId: twin.id, warehouseId: second.locationId, sellerId: second.sellerId },
    lotId,
    2,
  );
  const { dossier, ...check } = await ctx.prisma.cosmeticCompliance.findUniqueOrThrow({
    where: { id: approval },
  });
  await ctx.prisma.cosmeticCompliance.create({
    data: {
      ...check,
      dossier: dossier!,
      id: randomUUID(),
      productId: twin.id,
      sellerId: second.sellerId,
    },
  });

  const url = '/v1/client/market/basket';
  // Two pieces at each salon: all that is approved there.
  const buy = async (email: string) => {
    const client = await clientLogin(ctx, email);
    const basket = async () => (await ctx.http().get(url).set(client).expect(200)).body;
    const put = async (path: string, body: object) => {
      const { revision } = await basket();
      return ctx
        .http()
        .put(url + path)
        .set(client)
        .send({ ...body, revision });
    };
    const added = [];
    for (const ref of [marketOfferId, twin.marketOfferId])
      added.push((await put('/items/' + ref, { quantity: 2 })).status);
    if (added[0] === 200) await put('/pickups/' + first.slug, { pickupAt });
    if (added[1] === 200)
      await put('/pickups/' + second.slug, { pickupAt: (await pickupSlots(ctx, second))[0] });
    const { version } = (await basket()).calculation;
    await ctx
      .http()
      .post(url + '/confirm')
      .set(client)
      .send({ version })
      .expect(200);
    const { body } = await ctx
      .http()
      .post('/v1/client/market/orders')
      .set(client)
      .set('Idempotency-Key', randomUUID())
      .send({ version })
      .expect(201);
    return { added, order: body.order };
  };
  const held = () => ctx.prisma.$queryRaw`
    SELECT h.product_id, c.lot_id, a.quantity FROM stock_hold h
    JOIN lot_allocation a ON a.order_item_id = h.source_id
    JOIN cosmetic_compliance c ON c.id = a.compliance_id ORDER BY h.product_id`;
  const here = { product_id: productId, lot_id: lotId, quantity: 2 };
  const there = { ...here, product_id: twin.id };

  const { order } = await buy('one@example.org');
  expect(await held()).toHaveLength(2);
  expect(await held()).toEqual(expect.arrayContaining([here, there]));
  const part = order.parts.find((p: { locationId: string }) => p.locationId === locationId);
  await change(part.id, { status: 'cancelled' }).expect(200);
  await change(part.id, { status: 'cancelled' }).expect(409);
  expect(await held()).toEqual([there]);
  // Only the freed pieces can be bought again.
  const next = await buy('two@example.org');
  expect(next.added).toEqual([200, 409]);
  expect(await held()).toHaveLength(2);
  expect(await held()).toEqual(expect.arrayContaining([here, there]));
});

it('a Market order of many cosmetics takes as many queries as an order of one', async () => {
  await enableChecks();
  const salon = await openSalon(ctx, await signUp(ctx, 'many@example.org'), 'Many');
  const offers: { id: string; marketOfferId: string; checks: string[] }[] = [];
  for (let n = 0; n < 6; n++) {
    const { id, marketOfferId, catalogProductId } = await createOffer(ctx, salon, 'Mask ' + n, 100);
    await ctx.prisma.catalogProduct.update({
      where: { id: catalogProductId! },
      data: { category: 'hair_care' },
    });
    const { variantId, product } = await ctx.prisma.sellerOffer.findUniqueOrThrow({
      where: { legacyProductId: id },
      include: { product: { include: { catalogProduct: true } } },
    });
    const checks = [];
    for (const expiresOn of ['2099-01-01', '2098-01-01']) {
      const lot = await ctx.prisma.lot.create({
        data: {
          variantId: variantId!,
          code: expiresOn,
          manufacturer: 'Lab',
          expiresOn: new Date(expiresOn),
        },
      });
      const scope = { productId: id, warehouseId: salon.locationId, sellerId: salon.sellerId };
      await reconcileLot(ctx.prisma, scope, lot.id, 2);
      const check = await ctx.prisma.cosmeticCompliance.create({
        data: {
          productId: id,
          sellerId: salon.sellerId,
          lotId: lot.id,
          countryCode: 'PL',
          settingsVersion: 1,
          dossier,
          barcode: product.barcode,
          variantLabel: product.variantLabel,
          cardUpdatedAt: product.catalogProduct!.updatedAt,
          submittedBy: salon.owner.userId,
          status: 'approved',
          reviewedBy: admin.userId,
          reviewedAt: new Date(Date.now() - 1000),
          labelChecked: true,
          validUntil: new Date(Date.now() + 86400000),
        },
      });
      checks.push(check.id);
    }
    offers.push({ id, marketOfferId, checks });
  }
  const client = await clientLogin(ctx, 'many.client@example.org');
  const url = '/v1/client/market/basket';
  const send = (method: 'put' | 'post', path: string, body: object) =>
    ctx.http()[method](path).set(client).send(body);
  const [pickupAt] = await pickupSlots(ctx, salon);

  /** The queries of reading, confirming and ordering a basket of these offers. */
  const buy = async (chosen: typeof offers, quantity: number) => {
    let { revision } = (await ctx.http().get(url).set(client).expect(200)).body;
    for (const { marketOfferId } of chosen)
      ({ revision } = (
        await send('put', url + '/items/' + marketOfferId, { quantity, revision }).expect(200)
      ).body);
    await send('put', url + '/pickups/' + salon.slug, { pickupAt, revision }).expect(200);
    timings.length = 0;
    const { version } = (await ctx.http().get(url).set(client).expect(200)).body.calculation;
    await send('post', url + '/confirm', { version }).expect(200);
    const { body } = await send('post', '/v1/client/market/orders', { version })
      .set('Idempotency-Key', randomUUID())
      .expect(201);
    expect(body.order.parts[0].items).toHaveLength(chosen.length);
    expect(timings).toHaveLength(3);
    return timings.map((t) => t.dbQueries);
  };
  // The first order holds a piece of the LOT that expires first.
  const one = await buy(offers.slice(0, 1), 1);
  expect(await buy(offers, 2)).toEqual(one);

  // Every line took its own LOTs, the first to expire first, past what is held.
  const allocated = async ({ id }: { id: string }, quantity: number) =>
    (
      await ctx.prisma.lotAllocation.findMany({
        where: { orderItem: { productId: id, quantity } },
      })
    ).map((a) => [a.complianceId, a.quantity]);
  const [first, ...others] = offers;
  expect(await allocated(first!, 1)).toEqual([[first!.checks[1], 1]]);
  expect((await allocated(first!, 2)).sort()).toEqual(first!.checks.map((id) => [id, 1]).sort());
  for (const offer of others) expect(await allocated(offer, 2)).toEqual([[offer.checks[1], 2]]);
});

it('uses the salon calendar for the last usable day of a LOT', async () => {
  await enableChecks();
  lotId = await batch('Local', 1);
  const id = await approve();
  const now = Date.now();
  const west = 'Pacific/Pago_Pago';
  const east = 'Pacific/Kiritimati';
  const expiry = localToday(now, west);
  await ctx.prisma.lot.update({ where: { id: lotId }, data: { expiresOn: new Date(expiry) } });
  for (const [timezone, status] of [
    [west, 'approved'],
    [east, 'invalid'],
  ] as const) {
    await ctx.prisma.location.update({ where: { id: locationId }, data: { timezone } });
    const result = await ctx
      .http()
      .get(path + '/' + id)
      .set(owner.auth)
      .expect(200);
    expect(result.body.status).toBe(status);
  }
  await place(await guest()).expect(409);
  await submit(lotId, 2).expect(409);
});

it('debits the LOT expiring today in the salon before a later LOT on delivery', async () => {
  await enableChecks();
  const today = localToday(Date.now(), 'Europe/Warsaw');
  const later = await batch('Later', 2);
  const first = await batch('Today', 2);
  for (const [id, expiry] of [
    [later, addDays(today, 30)],
    [first, today],
  ] as const) {
    await ctx.prisma.lot.update({ where: { id }, data: { expiresOn: new Date(expiry) } });
    await approve(id);
  }
  const order = (await place(await guest()).expect(201)).body;
  await change(order.id, { status: 'accepted' }).expect(200);
  await change(order.id, ship).expect(200);
  await change(order.id, { status: 'delivered' }).expect(200);
  const balances = await ctx.prisma.stockBalance.findMany({ where: { productId } });
  expect(Object.fromEntries(balances.map((b) => [b.lotId, b.quantity]))).toEqual({
    [first]: 1,
    [later]: 2,
    null: 1,
  });
});

it('balances LOTs and pending stock after each of 50 seeded sales, returns and receipts', async () => {
  const { visit, url } = await makeVisit();
  await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
  const scope = { warehouseId: locationId, sellerId, productId };
  const id = await batch('Received', 3);
  const sales: string[] = [];
  let expected = 5;
  let seed = 44;
  for (let i = 0; i < 50; i++) {
    seed = (seed * 16807) % 2147483647;
    const action = seed % 3;
    if (action === 0 && sales.length) {
      await ctx
        .http()
        .delete(url + '/products/' + sales.pop())
        .set(owner.auth)
        .expect(200);
      expected++;
    } else if (action === 1 && expected > 0) {
      const { body } = await ctx
        .http()
        .post(url + '/products')
        .set(owner.auth)
        .send({ productId, quantity: 1 })
        .expect(201);
      const sale = body.sales.find((row: { id: string }) => !sales.includes(row.id));
      sales.push(sale.id);
      expected--;
    } else {
      await ctx
        .http()
        .post(base + '/products/' + productId + '/restock')
        .set(owner.auth)
        .send({ quantity: 2 })
        .expect(200);
      expected += 2;
      await reconcileLot(ctx.prisma, scope, id, expected);
    }
    const row = await ctx.prisma.product.findUniqueOrThrow({
      where: { id: productId },
      include: { stockBalances: true },
    });
    expect(row.stockQuantity).toBe(expected);
    expect(row.stockBalances.reduce((sum, b) => sum + b.quantity, 0)).toBe(expected);
  }
}, 30_000);

it('assigns the full 100,000 pieces to a LOT and returns them all to review on a zero count', async () => {
  await ctx
    .http()
    .post(base + '/products/' + productId + '/restock')
    .set(owner.auth)
    .send({ quantity: 99_995 })
    .expect(200);
  const id = await batch('Full', 100_000);
  const balances = async () =>
    Object.fromEntries(
      (await ctx.prisma.stockBalance.findMany({ where: { productId } })).map((b) => [
        b.lotId,
        b.quantity,
      ]),
    );
  expect(await balances()).toEqual({ [id]: 100_000, null: 0 });
  await reconcileLot(ctx.prisma, { warehouseId: locationId, sellerId, productId }, id, 0);
  expect(await balances()).toEqual({ null: 100_000 });
});

it('keeps the Market reservation when a visit sale clears the LOT breakdown', async () => {
  await enableChecks();
  lotId = await batch('A', 3);
  await approve();
  const order = (await place(await guest(2)).expect(201)).body;
  const stock = base + '/shop/stock/products/' + productId;
  const read = async () => (await ctx.http().get(stock).set(owner.auth).expect(200)).body;
  const before = await read();
  expect(before.lots).toMatchObject([{ id: lotId, held: 2 }]);
  const { visit, url } = await makeVisit();
  await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
  const [sale, count] = await Promise.all([
    ctx
      .http()
      .post(url + '/products')
      .set(owner.auth)
      .send({ productId, quantity: 1 }),
    ctx
      .http()
      .patch(stock)
      .set(owner.auth)
      .send({ action: 'count', lotId, quantity: 2, version: before.version }),
  ]);
  expect(sale.status).toBe(201);
  if (count.status === 409) expect(count.body.error.code).toBe('VERSION_CONFLICT');
  else expect(count.status).toBe(200);
  const review = await read();
  expect(review).toMatchObject({ stockQuantity: 4, pending: 4, held: 2, lots: [] });
  const recount = (quantity: number) =>
    ctx.http().patch(stock).set(owner.auth).send({
      action: 'add',
      manufacturer: 'Lab',
      code: 'A',
      expiresOn: null,
      paoMonths: 6,
      quantity,
      version: review.version,
    });
  const refused = await recount(1).expect(409);
  expect(refused.body.error.code).toBe('OUT_OF_STOCK');
  expect(await read()).toEqual(review);
  expect((await recount(2).expect(200)).body.lots).toMatchObject([
    { id: lotId, quantity: 2, held: 2 },
  ]);
  await change(order.id, { status: 'accepted' }).expect(200);
  await change(order.id, ship).expect(200);
});

it('does not allocate the same LOT piece to a visit and a Market order', async () => {
  await enableChecks();
  lotId = await batch('A', 1);
  const complianceId = await approve();
  const { token, url } = await makeVisit();
  await ctx
    .http()
    .post('/v1/public/appointments/' + token + '/products')
    .send({ productId })
    .expect(200);
  const { id: reservationId } = await ctx.prisma.productReservation.findFirstOrThrow({
    where: { productId },
  });
  await ctx.prisma.lotAllocation.create({ data: { reservationId, complianceId, quantity: 1 } });
  const request = await guest();
  const refused = await place(request).expect(409);
  expect(refused.body.error.code).toBe('COMPLIANCE_REQUIRED');
  expect(await holds()).toEqual([{ source: 'visit', quantity: 1 }]);
  await ctx
    .http()
    .post(url + '/reservations/' + reservationId + '/cancel')
    .set(owner.auth)
    .expect(200);
  await place(request).expect(201);
  expect(await holds()).toEqual([{ source: 'order', quantity: 1 }]);
});

it('blocks an expired local batch at the counter and visit without Market checks or partial writes', async () => {
  const id = await batch('LOCAL', 2);
  const key = { productId, sellerId, lotId: id };
  const today = localToday(Date.now(), 'Europe/Warsaw');
  await ctx.prisma.offerLotLabel.create({
    data: { ...key, expiresOn: new Date(addDays(today, -1)) },
  });
  const { visit, url } = await makeVisit();
  await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
  const sell = () =>
    ctx
      .http()
      .post(url + '/products')
      .set(owner.auth)
      .send({ productId, quantity: 1 });
  const counter = () =>
    ctx
      .http()
      .post(base + '/counter-sales')
      .set(owner.auth)
      .set('Idempotency-Key', 'expired-sale')
      .send({
        paymentMethod: 'card',
        items: [{ productId, quantity: 1, available: 5, unitPriceGrosze: 2500 }],
      });
  for (const request of [sell, counter]) {
    expect((await request().expect(409)).body.error.code).toBe('LOT_EXPIRED');
  }
  expect(await ctx.prisma.counterSale.count()).toBe(0);
  expect(await ctx.prisma.productSale.count()).toBe(0);
  expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(0);
  expect(
    await ctx.prisma.stockBalance.findFirst({ where: { productId, lotId: id } }),
  ).toMatchObject({ quantity: 2 });
  await ctx.prisma.offerLotLabel.update({
    where: { productId_sellerId_lotId: key },
    data: { expiresOn: new Date(today), revision: { increment: 1 } },
  });
  await sell().expect(201);
});
