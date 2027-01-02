import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { SALES_TAX_ADDED } from '../src/reports/sales-tax-added';
import { ShippingService } from '../src/shop/shipping.service';
import { bookOnline, drainNow, lastCode, type Salon } from './audit-notif-helpers';
import { publishMarket } from './country-fixture';
import {
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Sales tax of US salons (owner 01.01.2027): on top of the prices, by the owner's own percents.
 * Every path that takes money stores what was taken. The example of the pictures: services 50.00
 * not taxed, products 24.00 at 8.25 % = 1.98, a tip of 13.32, together 89.30.
 */
const TZ = 'America/Chicago';
const US = {
  name: 'Main Street Barbers',
  addressLine: '123 Main St',
  city: 'Austin',
  country: 'US',
  postalCode: '78701',
  state: 'TX',
};
const today = localToday(Date.now(), TZ);
const yesterday = addDays(today, -1);

let ctx: TestContext, owner: SignedInUser, kasia: SignedInUser;
let orgId: string, locationId: string, base: string, slug: string;
let haircut: string, beard: string, staffId: string, oil: string, customerId: string;
let minute: number;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

const http = () => ctx.http();
type Body = Record<string, unknown>;
const get = async (path: string, query: Body = {}, user = owner) =>
  (await http().get(`${base}${path}`).query(query).set(user.auth).expect(200)).body;
const post = (path: string, body: object, user = owner) =>
  http().post(`${base}${path}`).set(user.auth).send(body);
const settings = (body: object, user = owner) =>
  http().put(`${base}/reports/sales-tax-settings`).set(user.auth).send(body);
const tax = (servicePercent: number, productPercent: number) =>
  settings({ servicePercent, productPercent }).expect(200);
const row = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
const shape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error?.issues ?? []).toEqual([]);

async function setUp(location: object) {
  await resetState(ctx);
  minute = 0;
  owner = await signUp(ctx, 'owner@example.com');
  kasia = await signUp(ctx, 'kasia@example.com');
  orgId = (
    await http().post('/v1/organizations').set(owner.auth).send({ name: 'Main Street' }).expect(201)
  ).body.id;
  const made = await http()
    .post(`/v1/organizations/${orgId}/locations`)
    .set(owner.auth)
    .send(location)
    .expect(201);
  locationId = made.body.id;
  slug = made.body.slug;
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = async (name: string, priceGrosze: number) =>
    (await post('/services', { name, durationMinutes: 5, priceGrosze }).expect(201)).body
      .id as string;
  haircut = await service('Haircut', 5000);
  beard = await service('Beard', 2000);
  staffId = (
    await post('/staff', { displayName: 'Kasia', serviceIds: [haircut, beard] }).expect(201)
  ).body.id;
  await ctx.prisma.staffMember.update({
    where: { id: staffId },
    data: { commissionPermille: 400, productCommissionPermille: 100, userId: kasia.userId },
  });
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: kasia.userId,
      role: 'staff',
      permissionOverrides: { viewOwnEarnings: true },
      locations: { create: { locationId } },
    },
  });
  oil = (await post('/products', { name: 'Oil', priceGrosze: 2400, stockQuantity: 50 }).expect(201))
    .body.id;
  customerId = (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Jan Nowak', phone: '+12125550100' },
    })
  ).id;
}
beforeEach(() => setUp(US));

/** A visit that took place and is not paid. Each one five minutes after the other. */
async function visit(data: object = {}, date = today) {
  const startAt = new Date(zonedToInstant(date, (minute += 5), TZ));
  const endAt = new Date(+startAt + 5 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId: haircut,
      customerId,
      status: 'completed',
      source: 'manual',
      priceGrosze: 5000,
      durationMinutes: 5,
      bufferMinutes: 0,
      startAt,
      endAt,
      blockedUntil: endAt,
      ...data,
    },
  });
}
const addOil = async (id: string, quantity = 1) =>
  (await post(`/appointments/${id}/products`, { productId: oil, quantity }).expect(201)).body;
const version = async (id: string) => (await row(id)).version;
const pay = async (id: string, body: object = {}) =>
  post(`/appointments/${id}/payment`, { version: await version(id), paid: true, ...body });
const unpay = async (id: string) =>
  post(`/appointments/${id}/payment`, { version: await version(id), paid: false });
const checkout = (
  id: string,
  body: { tipGrosze?: number; totalGrosze: number; [key: string]: unknown },
) =>
  pay(id, {
    checkout: {
      method: 'card',
      tipGrosze: 0,
      ...(body.tipGrosze && { payTipNow: false }),
      ...body,
    },
  });
/** What the card of an unpaid visit says is left to pay. */
const due = async (id: string) => {
  const a = await get(`/appointments/${id}`);
  const less = a.discountGrosze + (a.paidBonusGrosze ?? 0) + (a.voucherGrosze ?? 0);
  const { serviceTaxGrosze, productTaxGrosze } = a.salesTax;
  return Math.max(
    0,
    a.priceGrosze + (a.productsGrosze ?? 0) + serviceTaxGrosze + productTaxGrosze - less,
  );
};
/** "Paid" as the current screens send it: with the sum that is shown. */
const settle = async (id: string, body: object = {}) =>
  pay(id, { dueGrosze: await due(id), ...body });
const voucher = async (amountGrosze: number) =>
  (await post('/gift-vouchers', { amountGrosze }).expect(201)).body as { id: string; code: string };
const redeem = (code: string, appointmentId: string, amountGrosze: number, id: string) =>
  post(`/gift-vouchers/${id}/redeem`, { appointmentId, amountGrosze, code });
async function bonuses(balance: number, rules: object = {}) {
  const program = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true, ...rules },
  });
  return ctx.prisma.loyaltyAccount.create({
    data: { customerId, programId: program.id, balance, currency: 'USD' },
  });
}
const NONE = {
  serviceTaxGrosze: 0,
  productTaxGrosze: 0,
  serviceTaxRate: null,
  productTaxRate: null,
};
const till = () => get('/reports/till-close', { date: today });
const report = () => get('/reports', { from: today, to: today });
const other = async (method: string) =>
  (await till()).otherPayments.find((p: { method: string }) => p.method === method);

describe('the two percents', () => {
  it('only the owner sets them: 0–20, three decimals; 0 until then', async () => {
    expect(await get('/reports/sales-tax-settings')).toEqual({
      configured: false,
      servicePercent: 0,
      productPercent: 0,
    });
    for (const body of [
      { servicePercent: 20.001, productPercent: 0 },
      { servicePercent: -1, productPercent: 0 },
      { servicePercent: 8.8755, productPercent: 0 },
      { servicePercent: 8 },
      { servicePercent: 8, productPercent: 8, state: 'TX' },
    ])
      await settings(body).expect(400);
    await settings({ servicePercent: 1, productPercent: 1 }, kasia).expect(403);
    await http().get(`${base}/reports/sales-tax-settings`).set(kasia.auth).expect(403);
    const saved = (await tax(8.875, 20)).body;
    shape('SalesTaxSettings', saved);
    expect(saved).toEqual({ configured: true, servicePercent: 8.875, productPercent: 20 });
    expect(await get('/reports/sales-tax-settings')).toEqual(saved);
    await tax(8.875, 20);
    const log = await ctx.prisma.auditLog.findMany({
      where: { action: 'location.sales_tax_set' },
    });
    expect(log.map((l) => l.metadata)).toEqual([
      { fields: ['servicePercent', 'productPercent'], date: today },
    ]);
  });

  it('a change is for today: visits of earlier days and paid ones keep their amounts', async () => {
    await ctx.prisma.salesTaxSetting.create({
      data: {
        locationId,
        fromDate: new Date(addDays(today, -10)),
        serviceRate: 5000,
        productRate: 6000,
      },
    });
    const paid = await visit();
    await settle(paid.id, { method: 'cash' });
    const old = await visit({}, yesterday);
    await tax(10, 10);
    const now = await visit();
    for (const { id } of [old, now]) await settle(id, { method: 'cash' });
    expect((await row(paid.id)).serviceTaxGrosze).toBe(250);
    expect((await row(old.id)).serviceTaxGrosze).toBe(250);
    expect((await row(now.id)).serviceTaxGrosze).toBe(500);
  });

  it('a US salon has no VAT, not even one set before it moved there', async () => {
    await ctx.prisma.vatSetting.create({
      data: {
        locationId,
        fromDate: new Date('2026-01-01'),
        vatPayer: true,
        serviceVatPermille: 230,
        productVatPermille: 230,
      },
    });
    const refused = await http()
      .put(`${base}/reports/vat-settings`)
      .set(owner.auth)
      .send({ vatPayer: false });
    expect(refused.status).toBe(409);
    expectError(refused.body, 'TAX_NOT_IN_COUNTRY');
    const { id } = await visit();
    await pay(id, { method: 'cash' });
    expect(await get('/reports/day-net', { date: today })).toMatchObject({
      vatConfigured: false,
      vatGrosze: null,
      revenueGrosze: 5000,
      netGrosze: 3000,
      salesTaxGrosze: 0,
    });
  });
});

describe('a visit', () => {
  beforeEach(() => tax(0, 8.25));

  it('checkout by card: the sums of the picture, on the receipt of the client too', async () => {
    const { id } = await visit();
    await addOil(id);
    const before = await get(`/appointments/${id}`);
    shape('AppointmentDetail', before);
    expect(before.salesTax).toEqual({
      servicePercent: 0,
      productPercent: 8.25,
      serviceTaxGrosze: 0,
      productTaxGrosze: 198,
    });
    // An app that knows nothing about the tax.
    const old = await checkout(id, { tipGrosze: 1332, totalGrosze: 8732 });
    expect(old.status).toBe(409);
    expectError(old.body, 'VERSION_CONFLICT');
    expect(await row(id)).toMatchObject({ paidAt: null, ...NONE });

    const res = await checkout(id, { tipGrosze: 1332, totalGrosze: 8930 });
    expect(res.status).toBe(200);
    shape('AppointmentDetail', res.body);
    expect(res.body.salesTax).toEqual(before.salesTax);
    expect(await row(id)).toMatchObject({
      serviceTaxGrosze: 0,
      productTaxGrosze: 198,
      serviceTaxRate: 0,
      productTaxRate: 8250,
      paymentMethod: 'card',
    });
    expect(await other('card')).toMatchObject({
      visitsGrosze: 8930,
      productsGrosze: 2400,
      salesTaxGrosze: 198,
      totalGrosze: 8930,
    });

    // The rate of later does not change what was taken.
    await tax(20, 20);
    expect((await get(`/appointments/${id}`)).salesTax).toEqual(before.salesTax);

    await unpay(id);
    expect(await row(id)).toMatchObject({ paidAt: null, ...NONE });
    expect(await other('card')).toBeUndefined();
  });

  it('checkout in cash, and in two ways: the till holds the tax', async () => {
    const cash = await visit();
    await addOil(cash.id);
    expect((await checkout(cash.id, { method: 'cash', totalGrosze: 7598 })).status).toBe(200);
    expect(await till()).toMatchObject({
      expectedCashGrosze: 7598,
      visitsCashGrosze: 7598,
      visitsProductsGrosze: 2400,
      salesTaxCashGrosze: 198,
    });
    await unpay(cash.id);
    const split = (cashGrosze: number, totalGrosze: number) =>
      checkout(cash.id, { method: 'mixed', cashGrosze, totalGrosze });
    expect((await split(7500, 7400)).status).toBe(409);
    // Everything but 0.98 of the tax.
    expect((await split(7500, 7598)).status).toBe(200);
    shape('TillClose', await till());
    expect(await till()).toMatchObject({
      expectedCashGrosze: 7500,
      visitsProductsGrosze: 2400,
      salesTaxCashGrosze: 100,
      otherPayments: [{ method: 'card', visitsGrosze: 98, productsGrosze: 0, salesTaxGrosze: 98 }],
    });
    const day = await get('/reports/day-summary', { date: today });
    expect(day.payments).toEqual([{ method: 'cash', amountGrosze: 7400 }]);
    expect(day).toMatchObject({ totalGrosze: 7400, salesTaxGrosze: 198 });
  });

  it('taxes what is left after discounts; services and products once each, half up', async () => {
    await tax(8.875, 8.25);
    const { id } = await visit({
      discountGrosze: 1000,
      tierDiscountGrosze: 600,
      tierName: 'Gold',
      tierDiscountPercent: 12,
    });
    await addOil(id, 3);
    // (50 − 10 + 20 − 5) × 8.875 % = 4.88125; 72 × 8.25 % = 5.94
    const res = await checkout(id, {
      serviceIds: [beard],
      discountGrosze: 500,
      totalGrosze: 5500 + 7200 + 488 + 594,
    });
    expect(res.status).toBe(200);
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 488, productTaxGrosze: 594 });
    await tax(0.5, 0);
    const half = await visit({ priceGrosze: 2500 });
    // 0.125 → 13 cents
    expect((await checkout(half.id, { totalGrosze: 2513 })).status).toBe(200);
    const less = await visit({ priceGrosze: 2499 });
    expect((await checkout(less.id, { totalGrosze: 2511 })).status).toBe(200);
  });

  it('a gift voucher pays the tax too and does not make it smaller', async () => {
    await tax(10, 8.25);
    const bill = 5000 + 2400 + 500 + 198;
    const whole = await visit();
    await addOil(whole.id);
    const big = await voucher(20000);
    const all = {
      method: 'voucher',
      voucherCode: big.code,
      voucherGrosze: bill + 300,
      tipGrosze: 300,
      totalGrosze: bill + 300,
    };
    expect((await checkout(whole.id, all)).status).toBe(200);
    const part = await visit();
    await addOil(part.id);
    const small = await voucher(7500);
    const some = {
      method: 'voucher',
      voucherCode: small.code,
      voucherGrosze: 7500,
      restMethod: 'cash',
      totalGrosze: bill,
    };
    expect((await checkout(part.id, some)).status).toBe(200);
    for (const { id } of [whole, part])
      expect(await row(id)).toMatchObject({ serviceTaxGrosze: 500, productTaxGrosze: 198 });
    // 75.00 of the voucher: the service, the product and 1.00 of the tax.
    expect(await till()).toMatchObject({
      visitsCashGrosze: bill - 7500,
      visitsProductsGrosze: 0,
      salesTaxCashGrosze: bill - 7500,
      visitsVoucherGrosze: 7500,
    });
    const day = await get('/reports/day-report', { date: today });
    shape('DayReport', day);
    expect(day).toMatchObject({
      revenueGrosze: 14800,
      payments: [{ method: 'voucher', amountGrosze: 14800 }],
      salesTaxGrosze: 1396,
      commissionGrosze: 2 * (2000 + 240),
    });
    await unpay(part.id);
    expect(await row(part.id)).toMatchObject(NONE);
    expect(
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: small.id } })).balanceGrosze,
    ).toBe(7500);
  });

  it('a voucher noted before the payment may cover the tax, and no more', async () => {
    await tax(10, 8.25);
    const bill = 5000 + 2400 + 500 + 198;
    const { id } = await visit();
    await addOil(id);
    const card = await voucher(20000);
    const res = await redeem(card.code, id, 20000, card.id);
    expect(res.status).toBe(200);
    const { _sum } = await ctx.prisma.giftVoucherUse.aggregate({
      where: { appointmentId: id, undoneAt: null },
      _sum: { amountGrosze: true },
    });
    expect(_sum.amountGrosze).toBe(bill);
    expect((await pay(id, { dueGrosze: 0 })).status).toBe(200);
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 500, productTaxGrosze: 198 });
  });

  it('bonuses make the taxed amount smaller, and none are earned on the tax', async () => {
    await tax(10, 10);
    const account = await bonuses(9000);
    const { id } = await visit();
    await addOil(id);
    const paid = await pay(id, { method: 'cash', bonusGrosze: 2000, dueGrosze: 5940 });
    expect(paid.status).toBe(200);
    const { serviceTaxGrosze, productTaxGrosze, bonusServiceGrosze, bonusProductGrosze } =
      await row(id);
    expect(bonusServiceGrosze + bonusProductGrosze).toBe(2000);
    expect(serviceTaxGrosze).toBe((5000 - bonusServiceGrosze) / 10);
    expect(productTaxGrosze).toBe((2400 - bonusProductGrosze) / 10);
    expect((await till()).expectedCashGrosze).toBe(5400 + 540);
    await unpay(id);
    expect(await row(id)).toMatchObject(NONE);
    expect(
      (await ctx.prisma.loyaltyAccount.findUniqueOrThrow({ where: { id: account.id } })).balance,
    ).toBe(9000);
  });

  it('bonuses held for the visit are off the taxed amount before and after it', async () => {
    await tax(10, 0);
    const account = await bonuses(3000);
    await ctx.prisma.loyaltyAccount.update({
      where: { id: account.id },
      data: { reservedGrosze: 1500 },
    });
    const { id } = await visit({ status: 'confirmed', reservedBonusGrosze: 1500 });
    const seen = async () => (await get(`/appointments/${id}`)).salesTax.serviceTaxGrosze;
    expect(await seen()).toBe(350);
    await post(`/appointments/${id}/status`, { version: 1, status: 'completed' }).expect(200);
    expect(await seen()).toBe(350);
    expect((await checkout(id, { totalGrosze: 3850 })).status).toBe(200);
    expect(await row(id)).toMatchObject({ bonusServiceGrosze: 1500, serviceTaxGrosze: 350 });
  });

  it('marked paid later, without the checkout: the server adds the tax by itself', async () => {
    await tax(10, 8.25);
    const { id } = await visit({}, yesterday);
    await ctx.prisma.salesTaxSetting.create({
      data: { locationId, fromDate: new Date(yesterday), serviceRate: 4000, productRate: 4000 },
    });
    await addOil(id);
    // The rates of the day of the visit: 2.00 + 0.96.
    const wrong = await pay(id, { method: 'cash', dueGrosze: 7400 });
    expect(wrong.status).toBe(409);
    expectError(wrong.body, 'VERSION_CONFLICT');
    expect(await row(id)).toMatchObject({ paidAt: null, ...NONE });
    expect((await pay(id, { method: 'cash', dueGrosze: 7696 })).status).toBe(200);
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 200, productTaxGrosze: 96 });
    // Another method keeps the tax.
    expect((await pay(id, { method: 'card' })).status).toBe(200);
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 200, productTaxGrosze: 96 });
    // A product sold afterwards, and one taken back: by the rate it was paid with.
    await addOil(id, 2);
    const { id: saleId } = await ctx.prisma.productSale.findFirstOrThrow({
      where: { appointmentId: id, quantity: 2 },
    });
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 200, productTaxGrosze: 288 });
    await http()
      .delete(`${base}/appointments/${id}/products/${saleId}`)
      .set(owner.auth)
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect(await row(id)).toMatchObject({ serviceTaxGrosze: 200, productTaxGrosze: 96 });
    // "Did not come" gives the payment back, once the product is taken off.
    const { id: firstSale } = await ctx.prisma.productSale.findFirstOrThrow({
      where: { appointmentId: id },
    });
    await http()
      .delete(`${base}/appointments/${id}/products/${firstSale}`)
      .set(owner.auth)
      .expect((r) => expect(r.status).toBeLessThan(300));
    await post(`/appointments/${id}/status`, {
      version: await version(id),
      status: 'no_show',
    }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await row(id)).toMatchObject({ status: 'no_show', ...NONE });
  });

  it('written down afterwards as already paid', async () => {
    await tax(10, 0);
    const at = () => new Date(zonedToInstant(yesterday, 600 + (minute += 5), TZ)).toISOString();
    const walkIn = (dueGrosze?: number, start = at()) =>
      post('/appointments', {
        serviceId: haircut,
        staffId,
        start,
        customer: { name: 'Ann', phone: '+12125550199' },
        alreadyHappened: true,
        allowOutsideHours: true,
        paid: true,
        paymentMethod: 'cash',
        ...(dueGrosze !== undefined && { dueGrosze }),
      });
    // Yesterday there was no tax yet.
    expect((await walkIn(5500)).status).toBe(409);
    const old = await walkIn();
    expect(old.status).toBe(201);
    expect(await row(old.body.id)).toMatchObject({ serviceTaxGrosze: 0, serviceTaxRate: 0 });
    await ctx.prisma.salesTaxSetting.updateMany({ data: { fromDate: new Date(yesterday) } });
    const taxed = await walkIn(5500);
    expect(taxed.status).toBe(201);
    expect(await row(taxed.body.id)).toMatchObject({
      serviceTaxGrosze: 500,
      serviceTaxRate: 10000,
    });
    // An app that shows 50.00 and sends no sum: no visit at all.
    const visits = await ctx.prisma.appointment.count();
    const unseen = await walkIn();
    expect(unseen.status).toBe(409);
    expectError(unseen.body, 'SALES_TAX_ADDED');
    expect(await ctx.prisma.appointment.count()).toBe(visits);
    // What the form shows before it: the specialist's own price, happy hours, the tax of that day.
    await ctx.prisma.staffService.updateMany({
      where: { staffId, serviceId: haircut },
      data: { priceGrosze: 6000 },
    });
    const start = at();
    const price = await get('/appointments/price', { serviceId: haircut, staffId, start });
    shape('VisitPriceQuote', price);
    expect(price).toEqual({
      priceGrosze: 6000,
      salesTax: {
        servicePercent: 10,
        productPercent: 0,
        serviceTaxGrosze: 600,
        productTaxGrosze: 0,
      },
      dueGrosze: 6600,
    });
    expect((await walkIn(price.dueGrosze, start)).status).toBe(201);
    await http()
      .get(`${base}/appointments/price`)
      .query({ serviceId: haircut, staffId: randomUUID(), start })
      .set(kasia.auth)
      .expect(403);
  });

  it('paid without a sum while there is tax: refused in the language of the person', async () => {
    const { id } = await visit();
    const free = await visit();
    await addOil(id);
    await ctx.prisma.user.update({ where: { id: owner.userId }, data: { locale: 'ru' } });
    const unseen = await pay(id, { method: 'cash' });
    expect(unseen.status).toBe(409);
    expectError(unseen.body, 'SALES_TAX_ADDED');
    expect(unseen.body.error.message).toBe(SALES_TAX_ADDED.ru);
    expect(await row(id)).toMatchObject({ paidAt: null, version: 1, ...NONE });
    // No tax on this bill: as before.
    expect((await pay(free.id, { method: 'cash' })).status).toBe(200);
  });

  it('bonuses by the rules of the programme: the card says what they pay for', async () => {
    await tax(10, 8.25);
    const read = (id: string) => get(`/appointments/${id}`);
    await bonuses(9000, { spendServices: false, spendPercent: 100 });
    const first = await visit();
    await addOil(first.id);
    expect(await read(first.id)).toMatchObject({
      availableBonusGrosze: 2400,
      availableBonusServiceGrosze: 0,
    });
    // Only the product is paid with bonuses: the service keeps its whole tax.
    const paid = await pay(first.id, { method: 'cash', bonusGrosze: 2400, dueGrosze: 5500 });
    expect(paid.status).toBe(200);
    expect(await row(first.id)).toMatchObject({
      bonusServiceGrosze: 0,
      bonusProductGrosze: 2400,
      serviceTaxGrosze: 500,
      productTaxGrosze: 0,
    });
    // A gift voucher has paid 30.00 of the service: bonuses pay the other 20.00 and the product.
    await ctx.prisma.loyaltyProgram.updateMany({ data: { spendServices: true } });
    const second = await visit();
    await addOil(second.id);
    const card = await voucher(3000);
    expect((await redeem(card.code, second.id, 3000, card.id)).status).toBe(200);
    const seen = await read(second.id);
    shape('AppointmentDetail', seen);
    expect(seen).toMatchObject({ availableBonusGrosze: 4400, availableBonusServiceGrosze: 2000 });
    expect(
      (await pay(second.id, { method: 'cash', bonusGrosze: 4400, dueGrosze: 300 })).status,
    ).toBe(200);
    expect(await row(second.id)).toMatchObject({ serviceTaxGrosze: 300, productTaxGrosze: 0 });
  });

  it('the card of a paid visit still has its products', async () => {
    const { id } = await visit();
    await addOil(id);
    expect((await settle(id, { method: 'cash' })).body).toMatchObject({
      productsGrosze: 2400,
      salesTax: { productTaxGrosze: 198 },
    });
    expect((await addOil(id)).totalGrosze).toBe(4800);
    expect(await get(`/appointments/${id}`)).toMatchObject({
      productsGrosze: 4800,
      salesTax: { productTaxGrosze: 396 },
    });
  });

  describe('a rate lowered after a gift voucher has paid the bill', () => {
    const balance = async (id: string) =>
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).balanceGrosze;
    const payments = async (id: string) =>
      (await get(`/appointments/${id}/gift-voucher-payments`)) as {
        totalGrosze: number;
        payments: { voucherId: string; amountGrosze: number; undoneDate: string | null }[];
      };

    it('the checkout finishes and the excess is on the voucher again', async () => {
      await tax(10, 0);
      const { id } = await visit();
      const card = await voucher(6000);
      expect((await redeem(card.code, id, 6000, card.id)).status).toBe(200);
      expect(await balance(card.id)).toBe(500);
      await tax(4, 0);
      for (const totalGrosze of [300, 5200])
        expect((await checkout(id, { method: 'cash', totalGrosze })).status).toBe(409);
      expect(await balance(card.id)).toBe(500);
      const body = { method: 'cash', tipGrosze: 700, totalGrosze: 700, payTipNow: undefined };
      const twice = await Promise.all([checkout(id, body), checkout(id, body)]);
      expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await row(id)).toMatchObject({ serviceTaxGrosze: 200, tipGrosze: 700 });
      expect(await balance(card.id)).toBe(800);
      // The history says what happened: one payment undone, the smaller one in its place.
      const list = await payments(id);
      expect(list.totalGrosze).toBe(5200);
      expect(list.payments.map((p) => [p.amountGrosze, p.undoneDate !== null]).sort()).toEqual([
        [5200, false],
        [5500, true],
      ]);
      const day = await get('/reports/day-report', { date: today });
      expect(day).toMatchObject({ revenueGrosze: 5000, salesTaxGrosze: 200 });
      // Only the tip was paid in cash.
      expect((await till()).expectedCashGrosze).toBe(0);
      const event = await ctx.prisma.appointmentEvent.findFirstOrThrow({
        where: { appointmentId: id, type: 'paid' },
      });
      expect(event.data).toMatchObject({ voucherReturnedGrosze: 300 });
      // Taken back and paid again: nothing comes off twice.
      await unpay(id);
      expect(await balance(card.id)).toBe(800);
      expect((await checkout(id, { method: 'cash', totalGrosze: 0 })).status).toBe(200);
      expect(await balance(card.id)).toBe(800);
    });

    it('"paid" without the checkout gives it back too, from the last voucher first', async () => {
      await tax(10, 0);
      const { id } = await visit();
      const [first, last] = [await voucher(5300), await voucher(200)];
      expect((await redeem(first.code, id, 5300, first.id)).status).toBe(200);
      expect((await redeem(last.code, id, 200, last.id)).status).toBe(200);
      await tax(0, 0);
      expect((await pay(id, { dueGrosze: 0 })).status).toBe(200);
      expect(await balance(last.id)).toBe(200);
      expect(await balance(first.id)).toBe(300);
      expect((await payments(id)).totalGrosze).toBe(5000);
    });
  });

  it('several visits at once: each bill is taxed and rounded on its own', async () => {
    await tax(8.875, 0);
    const visits = [];
    for (const priceGrosze of [1001, 2002, 3003]) visits.push(await visit({ priceGrosze }));
    const answers = await Promise.all(visits.map((v) => settle(v.id, { method: 'cash' })));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    // 0.8884, 1.7768, 2.6652
    const taken = await Promise.all(visits.map(async (v) => (await row(v.id)).serviceTaxGrosze));
    expect(taken).toEqual([89, 178, 267]);
    expect((await till()).expectedCashGrosze).toBe(6006 + 534);
  });

  it('two checkouts at once take the tax once; a rate changed meanwhile is a conflict', async () => {
    const { id } = await visit();
    await addOil(id);
    const body = { totalGrosze: 7598 };
    const twice = await Promise.all([checkout(id, body), checkout(id, body)]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await row(id)).productTaxGrosze).toBe(198);

    const next = await visit();
    await addOil(next.id);
    const [changed, paid] = await Promise.all([tax(0, 10), checkout(next.id, body)]);
    expect(changed.status).toBe(200);
    // Either the sum that was seen is what was written, or nothing was.
    const saved = await row(next.id);
    if (paid.status === 200) expect(saved.productTaxGrosze).toBe(198);
    else {
      expectError(paid.body, 'VERSION_CONFLICT');
      expect(saved).toMatchObject({ paidAt: null, ...NONE });
    }
    const late = await visit();
    await addOil(late.id);
    expect((await checkout(late.id, body)).status).toBe(409);
    expect((await checkout(late.id, { totalGrosze: 7640 })).status).toBe(200);
  });
});

describe('settling the day', () => {
  it('the unpaid list, the shift and the close have the tax; a correction takes it back', async () => {
    await tax(10, 8.25);
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'managers', countCash: true },
    });
    const { id } = await visit();
    await addOil(id);
    const read = () => get('/reports/settlement', { date: today });
    const open = await read();
    shape('DaySettlement', open);
    expect(open.staff[0].visits[0]).toMatchObject({
      paid: false,
      amountGrosze: 7400,
      taxGrosze: 698,
      dueGrosze: 8098,
    });
    expect((await get('/reports/day-report', { date: today })).staff[0].rows[0]).toMatchObject({
      paid: false,
      amountGrosze: 8098,
    });
    expect((await settle(id, { method: 'cash' })).status).toBe(200);
    const done = await read();
    expect(done).toMatchObject({
      servicesGrosze: 5000,
      productsGrosze: 2400,
      salesTaxGrosze: 698,
      staff: [{ cashGrosze: 8098, totalGrosze: 7400, settled: true, missing: 0 }],
    });
    const closed = await http()
      .put(`${base}/reports/till-close`)
      .set(owner.auth)
      .send({ date: today, countedCashGrosze: 8098, fiscal: { totalGrosze: 8098 } })
      .expect(200);
    expect(closed.body.close).toMatchObject({ expectedCashGrosze: 8098, differenceGrosze: 0 });
    // Corrected after the close: the payment and its tax leave together.
    await unpay(id);
    expect(await till()).toMatchObject({
      expectedCashGrosze: 0,
      close: { expectedCashGrosze: 8098 },
    });
    expect((await report()).salesTax.totalGrosze).toBe(0);
  });

  it('the window of the specialist asks for the sums with the tax', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'reminder' },
    });
    await ctx.prisma.salesTaxSetting.create({
      data: { locationId, fromDate: new Date(yesterday), serviceRate: 10000, productRate: 0 },
    });
    await visit({}, yesterday);
    const day = await http()
      .get(`${base}/calendar`)
      .query({ from: today, to: today })
      .set(kasia.auth)
      .expect(200);
    expect(day.body.settle ?? day.body.settleWindow).toMatchObject({
      date: yesterday,
      missing: 1,
      missingGrosze: 5500,
    });
  });

  it('a shift confirmed while there was no tax stays confirmed', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'managers', countCash: true },
    });
    const { id } = await visit();
    await pay(id, { method: 'cash' });
    const before = await get('/reports/settlement', { date: today });
    await tax(10, 10);
    const after = await get('/reports/settlement', { date: today });
    expect(after.staff[0]).toEqual(before.staff[0]);
    expect(after.staff[0]).toMatchObject({ settled: true });
    expect(after.staff[0].visits[0].taxGrosze).toBeUndefined();
  });
});

describe('products without a visit', () => {
  beforeEach(() => tax(5, 8.25));
  const item = async (quantity = 1) => ({
    productId: oil,
    quantity,
    unitPriceGrosze: 2400,
    available: (await ctx.prisma.product.findUniqueOrThrow({ where: { id: oil } })).stockQuantity,
  });
  const sell = async (body: object, quantity = 1, key: string = randomUUID()) =>
    http()
      .post(`${base}/counter-sales`)
      .set(owner.auth)
      .set('Idempotency-Key', key)
      .send({ items: [await item(quantity)], ...body });

  it('sold over the counter: taxed once, taken back with the sale', async () => {
    const list = await get('/counter-sales/products');
    shape('CounterProducts', list);
    expect(list.salesTaxPercent).toBe(8.25);
    const wrong = await sell({ paymentMethod: 'cash', totalGrosze: 2400 });
    expect(wrong.status).toBe(409);
    expectError(wrong.body, 'PRICE_CHANGED');
    expect(await ctx.prisma.counterSale.count()).toBe(0);
    const sold = await sell({ paymentMethod: 'cash', totalGrosze: 2598 });
    expect(sold.status).toBe(201);
    shape('CounterSale', sold.body);
    expect(sold.body).toMatchObject({ totalGrosze: 2598, salesTaxGrosze: 198 });
    // An app that does not know the tax has shown 72.00: nothing is written.
    const unseen = await sell({ paymentMethod: 'card' }, 3);
    expect(unseen.status).toBe(409);
    expectError(unseen.body, 'SALES_TAX_ADDED');
    expect(await ctx.prisma.counterSale.count()).toBe(1);
    expect((await sell({ paymentMethod: 'card', totalGrosze: 7794 }, 3)).body).toMatchObject({
      totalGrosze: 7794,
      salesTaxGrosze: 594,
    });
    expect(await till()).toMatchObject({
      expectedCashGrosze: 2598,
      visitsCashGrosze: 2598,
      counterSalesCashGrosze: 2400,
      visitsProductsGrosze: 2400,
      salesTaxCashGrosze: 198,
      otherPayments: [{ method: 'card', totalGrosze: 7794, salesTaxGrosze: 594 }],
    });
    const day = await get('/day-sales', { date: today });
    shape('DaySales', day);
    expect(day).toMatchObject({ totalGrosze: 10392, salesTaxGrosze: 792 });
    expect((await report()).counterSales.totalGrosze).toBe(9600);
    expect((await report()).salesTax).toEqual({
      servicesGrosze: 0,
      productsGrosze: 792,
      totalGrosze: 792,
    });
    await post(`/counter-sales/${sold.body.id}/cancel`, {}).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    expect((await till()).expectedCashGrosze).toBe(0);
    expect((await report()).salesTax.totalGrosze).toBe(594);
  });

  it('a voucher pays for the products first and then for their tax', async () => {
    await ctx.prisma.product.update({ where: { id: oil }, data: { stockQuantity: 9 } });
    const left = async (id: string) =>
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).balanceGrosze;
    const before = await till();
    // 25.00 of 25.98: the product, 1.00 of its tax and 0.98 in cash.
    const small = await voucher(2500);
    const split = { paymentMethod: 'voucher', voucherCode: small.code, voucherGrosze: 2500 };
    const unseen = await sell({ ...split, voucherGrosze: 2400 });
    expect(unseen.status).toBe(409);
    expectError(unseen.body, 'SALES_TAX_ADDED');
    const sold = await sell({ ...split, restMethod: 'cash', totalGrosze: 2598 });
    expect(sold.body).toMatchObject({ totalGrosze: 2598, salesTaxGrosze: 198, restMethod: 'cash' });
    expect(await left(small.id)).toBe(0);
    const now = await till();
    expect(now.expectedCashGrosze - before.expectedCashGrosze).toBe(98);
    expect(now.counterSalesCashGrosze ?? 0).toBe(0);
    expect(now.salesTaxCashGrosze).toBe(98);
    expect((await report()).counterSales.payments).toEqual([
      { method: 'voucher', amountGrosze: 2400 },
    ]);
    expect((await report()).salesTax.productsGrosze).toBe(198);

    const big = await voucher(10000);
    const whole = await sell({
      paymentMethod: 'voucher',
      voucherCode: big.code,
      voucherGrosze: 2598,
      totalGrosze: 2598,
    });
    expect(whole.status).toBe(201);
    expect(await left(big.id)).toBe(7402);
    expect((await till()).salesTaxCashGrosze).toBe(98);
    const day = await get('/day-sales', { date: today });
    shape('DaySales', day);
    expect(day.sales.map((s: { paymentMethod: string }) => s.paymentMethod).sort()).toEqual([
      'cash',
      'voucher',
    ]);
    await post(`/counter-sales/${whole.body.id}/cancel`, {}).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    expect(await left(big.id)).toBe(10000);
  });

  it('put on the bill of a visit: taxed when the visit is paid', async () => {
    const { id } = await visit();
    await sell({ paymentMethod: null, appointmentId: id, totalGrosze: 2598 }).then((r) =>
      expect(r.status).toBe(400),
    );
    const res = await sell({ paymentMethod: null, appointmentId: id });
    expect(res.status).toBe(201);
    expect(res.body.totalGrosze).toBe(2400);
    expect((await get(`/appointments/${id}`)).salesTax).toMatchObject({
      serviceTaxGrosze: 250,
      productTaxGrosze: 198,
    });
    expect((await checkout(id, { totalGrosze: 7848 })).status).toBe(200);
  });

  it('a gift voucher sold is not taxed', async () => {
    await post('/gift-vouchers', { amountGrosze: 10000, paymentMethod: 'cash' }).expect(201);
    expect((await till()).expectedCashGrosze).toBe(10000);
    expect((await report()).salesTax.totalGrosze).toBe(0);
  });

  async function order(data: object = {}) {
    const product = await ctx.prisma.product.findUniqueOrThrow({ where: { id: oil } });
    const id = randomUUID();
    await ctx.prisma.clientOrder.create({ data: { id } });
    const location = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    await ctx.prisma.$transaction((tx) =>
      ctx.app.get(ShippingService).insert(tx, location, {
        id,
        clientOrderId: id,
        source: 'salon',
        email: 'ann@example.com',
        name: 'Ann',
        locale: 'en',
        country: 'US',
        destinationCountry: 'US',
        currency: 'USD',
        shippingGrosze: 0,
        totalGrosze: 4800,
        pickupAt: new Date(Date.now() + 86_400_000),
        items: {
          create: [
            {
              productId: oil,
              name: product.name,
              quantity: 2,
              unitPriceGrosze: 2400,
              currency: 'USD',
            },
          ],
        },
        ...data,
      }),
    );
    return id;
  }
  const change = (id: string, body: object) =>
    http().post(`${base}/shop/orders/${id}/status`).set(owner.auth).send(body);

  it('an order collected at the salon pays the tax when it is handed over', async () => {
    const id = await order();
    const list = await get('/shop/orders');
    shape('ShippingOrders', list);
    expect(list.orders[0]).toMatchObject({
      totalGrosze: 4800,
      salesTax: { percent: 8.25, taxGrosze: 396, totalGrosze: 5196 },
    });
    const wrong = await change(id, { status: 'delivered', totalGrosze: 4800 });
    expect(wrong.status).toBe(409);
    expectError(wrong.body, 'PRICE_CHANGED');
    const unseen = await change(id, { status: 'delivered' });
    expect(unseen.status).toBe(409);
    expectError(unseen.body, 'SALES_TAX_ADDED');
    expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'new',
      productTaxGrosze: 0,
    });
    expect(await ctx.prisma.productSale.count()).toBe(0);
    const given = await change(id, { status: 'delivered', totalGrosze: 5196 });
    expect(given.status).toBe(200);
    shape('ShippingOrder', given.body);
    expect(given.body.salesTax.taxGrosze).toBe(396);
    await tax(5, 20);
    expect((await get('/shop/orders')).orders[0].salesTax.taxGrosze).toBe(396);
    expect(await other('other')).toMatchObject({
      productsGrosze: 4800,
      salesTaxGrosze: 396,
      totalGrosze: 5196,
    });
    const day = await get('/reports/day-summary', { date: today });
    expect(day).toMatchObject({ totalGrosze: 4800, salesTaxGrosze: 396 });
    expect((await get('/reports/day-net', { date: today })).deliveryFeesGrosze).toBe(0);
  });

  it('a courier order and a cancelled one have no tax', async () => {
    const courier = await order({ pickupAt: null, status: 'shipped' });
    const off = await order();
    expect((await change(off, { status: 'cancelled' })).status).toBe(200);
    expect((await change(courier, { status: 'delivered' })).status).toBe(200);
    for (const o of (await get('/shop/orders')).orders) expect(o.salesTax).toBeUndefined();
    expect((await report()).salesTax.totalGrosze).toBe(0);
  });
});

describe('reports', () => {
  it('the tax is a line and a column of its own, never a part of the money of the salon', async () => {
    await tax(10, 8.25);
    const { id } = await visit();
    await addOil(id);
    await settle(id, { method: 'card' });
    const all = await report();
    shape('SalonReport', all);
    expect(all.salesTax).toEqual({ servicesGrosze: 500, productsGrosze: 198, totalGrosze: 698 });
    expect(all.totals).toMatchObject({ revenueGrosze: 5000, averageTicketGrosze: 5000 });
    expect(all.staff[0]).toMatchObject({ revenueGrosze: 5000, commissionGrosze: 2000 });
    expect(all.payments).toMatchObject([{ method: 'card', revenueGrosze: 5000 }]);
    const own = await get('/reports', { from: today, to: today }, kasia);
    expect(own.salesTax).toBeUndefined();

    const csv = async (name: string) =>
      (
        await http()
          .get(`${base}/reports/${name}`)
          .query({ from: today, to: today, locale: 'en' })
          .set(owner.auth)
          .expect(200)
      ).text.split('\r\n');
    const visits = await csv('visits-csv');
    expect(visits[0]).toMatch(/;Sales tax$/);
    expect(visits[1]).toMatch(/;6\.98$/);
    await addOil(id, 2);
    const products = await csv('products-csv');
    expect(products[0]).toMatch(/;Sales tax$/);
    expect(products.slice(1, 4).map((l) => l.split(';').at(-1))).toEqual(['1.98', '3.96', '5.94']);
  });
});

describe('what the client sees', () => {
  it('"plus tax" before the visit, and the receipt after it', async () => {
    await http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    const loc = await http().get(base).set(owner.auth).expect(200);
    await http()
      .patch(base)
      .set(owner.auth)
      .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    const profile = async () =>
      (await http().get(`/v1/public/locations/${slug}`).expect(200)).body as Body;
    expect(await profile()).not.toHaveProperty('plusTax');
    await tax(0, 8.25);
    expect((await profile()).plusTax).toEqual({ services: false, products: true });
    const salon = { slug, serviceId: haircut, staffId } as unknown as Salon;
    const start = new Date(zonedToInstant(addDays(today, 3), 600, TZ)).toISOString();
    const contact = {
      name: 'Ann',
      phone: '+1 212 555 0123',
      email: 'ann@example.com',
      locale: 'en',
      acceptTerms: true,
    };
    const { appointmentId: id, manageToken } = await bookOnline(ctx, salon, start, contact);
    const byLink = async () =>
      (await http().get(`/v1/public/appointments/${manageToken}`).expect(200)).body as Body;
    expect(await byLink()).not.toHaveProperty('plusTax');
    await tax(5, 8.25);
    shape('PublicAppointment', await byLink());
    expect((await byLink()).plusTax).toBe(true);
    // The letter about the visit says the same; the products on it are taxed too.
    await drainNow(ctx);
    const letter = ctx.mail.sent.filter((m) => m.to === contact.email).at(-1)!;
    expect(letter.text).toContain('Price: $50.00 plus tax');
    const products = await http()
      .get(`/v1/public/appointments/${manageToken}/products`)
      .expect(200);
    shape('VisitProducts', products.body);
    expect(products.body.plusTax).toBe(true);

    await http().post('/v1/client/auth/code').send({ email: contact.email, locale: 'en' });
    const session = await http()
      .post('/v1/client/auth/verify')
      .send({
        email: contact.email,
        code: lastCode(ctx, contact.email),
        locale: 'en',
        clientType: 'mobile',
      })
      .expect(200);
    const auth = { Authorization: `Bearer ${session.body.token}` };
    const mine = async () =>
      (await http().get(`/v1/client/appointments/${id}`).set(auth).expect(200)).body;
    expect(await mine()).toMatchObject({ plusTax: true });

    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        status: 'completed',
        startAt: new Date(zonedToInstant(today, 5, TZ)),
        endAt: new Date(zonedToInstant(today, 10, TZ)),
        blockedUntil: new Date(zonedToInstant(today, 10, TZ)),
      },
    });
    await addOil(id);
    await tax(0, 8.25);
    expect((await checkout(id, { tipGrosze: 1332, totalGrosze: 8930 })).status).toBe(200);
    const seen = await mine();
    shape('ClientAppointment', seen);
    expect(seen).not.toHaveProperty('plusTax');
    expect(seen.receipt).toEqual({
      items: [
        { name: 'Haircut', quantity: 1, amountGrosze: 5000 },
        { name: 'Oil', quantity: 1, amountGrosze: 2400 },
      ],
      discountGrosze: 0,
      bonusGrosze: 0,
      subtotalGrosze: 7400,
      servicePercent: 0,
      productPercent: 8.25,
      serviceTaxGrosze: 0,
      productTaxGrosze: 198,
      tipGrosze: 1332,
      totalGrosze: 8930,
      method: 'card',
    });
  });
});

describe('everywhere else', () => {
  it('nothing changes, even if rates were left from before', async () => {
    await setUp(LOCATION);
    for (const result of [
      await settings({ servicePercent: 1, productPercent: 1 }),
      await http().get(`${base}/reports/sales-tax-settings`).set(owner.auth),
    ]) {
      expect(result.status).toBe(409);
      expectError(result.body, 'TAX_NOT_IN_COUNTRY');
    }
    await ctx.prisma.salesTaxSetting.create({
      data: { locationId, fromDate: new Date('2026-01-01'), serviceRate: 9000, productRate: 9000 },
    });
    const { id } = await visit();
    await addOil(id);
    expect(await get(`/appointments/${id}`)).not.toHaveProperty('salesTax');
    expect((await checkout(id, { totalGrosze: 7400 })).status).toBe(200);
    expect(await row(id)).toMatchObject(NONE);
    const bodies = [
      await report(),
      await till(),
      await get('/reports/day-summary', { date: today }),
      await get('/reports/day-net', { date: today }),
      await get('/reports/day-report', { date: today }),
      await get('/reports/settlement', { date: today }),
      await get('/counter-sales/products'),
      await get('/day-sales', { date: today }),
      await get(`/appointments/${id}`),
    ];
    expect(JSON.stringify(bodies)).not.toMatch(/tax/i);
  });
});

it('a product put aside for a visit is taxed like any other on its bill', async () => {
  await publishMarket(ctx, 'US', 'USD', TZ);
  await tax(0, 8.25);
  const { id } = await visit();
  const held = await ctx.prisma.productReservation.create({
    data: {
      locationId,
      appointmentId: id,
      productId: oil,
      name: 'Oil',
      unitPriceGrosze: 2400,
      quantity: 1,
    },
  });
  const given = await post(`/appointments/${id}/reservations/${held.id}/hand-over`, {});
  expect(given.status).toBeLessThan(300);
  expect((await checkout(id, { totalGrosze: 7598 })).status).toBe(200);
  expect((await row(id)).productTaxGrosze).toBe(198);
});
