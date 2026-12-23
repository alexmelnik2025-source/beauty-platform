import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { generateToken, hashToken } from '../src/common/crypto';
import { suspendMarket } from './country-fixture';
import { reconcileLot } from '../src/shop/stock-lots';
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

let ctx: TestContext;
let owner: SignedInUser, admin: SignedInUser;
let locationId: string, sellerId: string, productId: string, variantId: string, lotId: string;
let base: string, checkout: string, path: string;

const dossier = {
  formulaVersion: '2',
  inci: 'Aqua, Glycerin',
  responsiblePersonEU: 'Lab, Polna 1, Warszawa',
  cpnp: { applicable: true, reference: 'test-123' },
  labelVersion: '3',
  physicalLabelEvidence: 'photo-1',
  packagingLanguages: ['pl', 'en'],
  mandatory: {
    language: 'pl',
    purpose: 'Maska do włosów',
    nominalContent: '100 ml',
    instructions: 'Spłukać po minucie',
    warnings: 'Unikać kontaktu z oczami',
    durability: 'Zużyć w ciągu 6 miesięcy po otwarciu',
  },
  documents: ['file-1'],
  packaging: 'Słoik',
  epr: 'test-456',
  transportRestrictions: 'Chronić przed mrozem',
};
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
async function guest(quantity = 1) {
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
    items: [{ productId, quantity }],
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
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  admin = await signUp(ctx, 'admin@example.com');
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
  lotId = await batch('A', 2);
  path =
    '/v1/organizations/' +
    salon.orgId +
    '/sellers/' +
    sellerId +
    '/offers/' +
    productId +
    '/compliance';
});

it('requires local information and evidence, independent physical inspection and the current submission', async () => {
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
  const second = await batch('B', 2);
  const request = await guest();
  await ctx.http().post(checkout).send(request).expect(409);
  const id = await approve();
  await ctx
    .http()
    .post(checkout)
    .send({ ...request, items: [{ productId, quantity: 3 }] })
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

it('shares the approved stock with visit holds, blocks expired handover and refuses a direct sale', async () => {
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
  const reserve = () =>
    ctx
      .http()
      .post('/v1/public/appointments/' + token + '/products')
      .send({ productId, quantity: 1 });
  await reserve().expect(409);
  const id = await approve();
  await reserve().expect(200);
  await place(await guest(2)).expect(409);
  await expire(id);
  await reserve().expect(409);
  await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'completed' } });
  const reservation = await ctx.prisma.productReservation.findFirstOrThrow({
    where: { productId },
  });
  const url = base + '/appointments/' + visit.id;
  await ctx
    .http()
    .post(url + '/reservations/' + reservation.id + '/hand-over')
    .set(owner.auth)
    .expect(409);
  await ctx
    .http()
    .post(url + '/products')
    .set(owner.auth)
    .set('Idempotency-Key', 'sale-test')
    .send({ productId, quantity: 1 })
    .expect(409);
  expect(
    await ctx.prisma.productReservation.findUnique({ where: { id: reservation.id } }),
  ).toMatchObject({ status: 'reserved' });
  expect(await ctx.prisma.productSale.count()).toBe(0);
});

it('requires a new decision when another version of the same market takes effect', async () => {
  await approve();
  await suspendMarket(ctx);
  await ctx.prisma.countrySettings.update({
    where: { countryCode_version: { countryCode: 'PL', version: 2 } },
    data: { marketEnabled: true },
  });
  const result = await place(await guest()).expect(409);
  expect(result.body.error.code).toBe('COMPLIANCE_REQUIRED');
});

it('does not lend the approval to a second offer of the same variant and LOT', async () => {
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
  checkout = '/v1/public/locations/' + salon.slug + '/shop/orders';
  productId = product.id;
  const result = await place(await guest()).expect(409);
  expect(result.body.error.code).toBe('COMPLIANCE_REQUIRED');
});

it('rejects a corrected EAN and a recalled or expired LOT', async () => {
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
