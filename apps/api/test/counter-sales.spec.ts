import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** "Sprzedaż": products sold over the counter, by the salon and by its specialists. */
let ctx: TestContext, owner: SignedInUser, anna: SignedInUser, ola: SignedInUser;
let orgId: string, locationId: string, base: string, serviceId: string;
let annaId: string, olaId: string, oil: string, paste: string;
const tz = 'Europe/Warsaw';
const today = localToday(Date.now(), tz);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

async function member(user: SignedInUser, role: 'staff' | 'manager', extra = {}) {
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      role,
      userId: user.userId,
      locations: { create: { locationId } },
      ...extra,
    },
  });
}
async function specialist(name: string, user: SignedInUser) {
  const { id } = await ctx.prisma.staffMember.create({
    data: {
      locationId,
      displayName: name,
      userId: user.userId,
      commissionPermille: 500,
      productCommissionPermille: 100,
    },
  });
  return id;
}
const product = async (name: string, priceGrosze: number, stockQuantity: number | null) =>
  (
    await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name, priceGrosze, stockQuantity, purchasePriceGrosze: 4000 })
      .expect(201)
  ).body.id as string;

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  anna = await signUp(ctx, 'anna@example.com');
  ola = await signUp(ctx, 'ola@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Combo', durationMinutes: 30, priceGrosze: 12000 })
    .expect(201);
  serviceId = service.body.id;
  annaId = await specialist('Anna', anna);
  olaId = await specialist('Ola', ola);
  await member(anna, 'staff', { permissionOverrides: { viewOwnEarnings: true } });
  await member(ola, 'staff');
  oil = await product('Olejek', 9000, 6);
  paste = await product('Pasta', 12000, 4);
});

const item = (
  productId: string,
  quantity = 1,
  available: number | null = productId === oil ? 6 : 4,
  unitPriceGrosze = productId === oil ? 9000 : 12000,
) => ({ productId, quantity, available, unitPriceGrosze });
const sell = (body: object, user = owner, key: string = randomUUID(), url = base) =>
  ctx.http().post(`${url}/counter-sales`).set(user.auth).set('Idempotency-Key', key).send(body);
const cancel = (id: string, user = owner, url = base) =>
  ctx.http().post(`${url}/counter-sales/${id}/cancel`).set(user.auth);
const read = async (path: string, user = owner) =>
  (await ctx.http().get(`${base}${path}`).set(user.auth).expect(200)).body;
const stock = async (id: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
const summary = (user = owner) => read(`/reports/day-summary?date=${today}`, user);
const till = () => read(`/reports/till-close?date=${today}`);

async function client(name = 'Adam') {
  return ctx.prisma.customer.create({
    data: { organizationId: orgId, name, phone: '+4850010' + String(Math.random()).slice(2, 6) },
  });
}
/** A visit of Adam today; `paid` = already paid by card. */
async function visit(staffId: string, options: { paid?: boolean; status?: 'confirmed' } = {}) {
  const customer = await client();
  const startAt = new Date(zonedToInstant(today, 10 * 60, tz));
  const endAt = new Date(+startAt + 30 * 60_000);
  const { id } = await ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      customerId: customer.id,
      status: options.status ?? 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 12000,
      ...(options.paid ? { paidAt: endAt, paymentMethod: 'card' } : {}),
    },
  });
  return { id, customerId: customer.id };
}

describe('the owner sells over the counter', () => {
  it('takes the stock and puts the money everywhere exactly once', async () => {
    const res = await sell({ items: [item(oil), item(paste, 2)], paymentMethod: 'cash' }).expect(
      201,
    );
    expect(res.body).toMatchObject({
      appointmentId: null,
      totalGrosze: 33000,
      paymentMethod: 'cash',
      sellerName: null,
      lines: [
        { productId: oil, quantity: 1, totalGrosze: 9000, remaining: 5 },
        { productId: paste, quantity: 2, totalGrosze: 24000, remaining: 2 },
      ],
    });
    expect([await stock(oil), await stock(paste)]).toEqual([5, 2]);

    expect(await summary()).toMatchObject({
      staff: [],
      totalGrosze: 33000,
      unassignedProductsGrosze: 33000,
      ownerShareGrosze: 33000,
      payments: [{ method: 'cash', amountGrosze: 33000 }],
    });
    expect(await till()).toMatchObject({
      expectedCashGrosze: 33000,
      visitsCashGrosze: 33000,
      visitsProductsGrosze: 33000,
      counterSalesCashGrosze: 33000,
      otherPayments: [],
    });
    const net = await read(`/reports/day-net?date=${today}`);
    expect(JSON.stringify(net)).toContain('33000');
    const report = await read(`/reports?from=${today}&to=${today}`);
    expect(report.products).toMatchObject({ totalGrosze: 33000, quantity: 3, staff: [] });
    expect(report.products.margin.costGrosze).toBe(12000);
    expect(report.counterSales).toEqual({
      sales: 1,
      totalGrosze: 33000,
      payments: [{ method: 'cash', amountGrosze: 33000 }],
    });
    // The services of the period stay what they were.
    expect(report.payments).toEqual([]);

    const csv = await ctx
      .http()
      .get(`${base}/reports/products-csv?from=${today}&to=${today}&locale=pl`)
      .set(owner.auth)
      .expect(200);
    expect(csv.text).toContain('Sprzedaż bez wizyty');
    expect(csv.text.match(/;Gotówka/g)).toHaveLength(2);
    expect(csv.text).toMatch(/Razem;;;;3;;330,00/);
    const history = await read(`/products/${paste}/stock-history`);
    expect(history.movements[0]).toMatchObject({ kind: 'sale', change: -2, quantityAfter: 2 });

    const day = await read(`/day-sales?date=${today}`);
    expect(day).toMatchObject({
      totalGrosze: 33000,
      sales: [
        {
          id: res.body.id,
          kind: 'counter',
          paymentMethod: 'cash',
          sellerName: null,
          recordedByName: expect.any(String),
          items: [
            { name: 'Olejek', quantity: 1, amountGrosze: 9000 },
            { name: 'Pasta', quantity: 2, amountGrosze: 24000 },
          ],
        },
      ],
    });
    const log = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'counter_sale.created' },
    });
    expect(log).toMatchObject({ actorUserId: owner.userId, entityId: res.body.id });
  });

  it('counts a card sale beside the cash drawer', async () => {
    await sell({ items: [item(oil)], paymentMethod: 'card' }).expect(201);
    expect(await till()).toMatchObject({
      expectedCashGrosze: 0,
      otherPayments: [
        {
          method: 'card',
          visits: 0,
          visitsGrosze: 0,
          productsGrosze: 9000,
          counterSalesGrosze: 9000,
          totalGrosze: 9000,
        },
      ],
    });
  });

  it("pays the chosen specialist's normal commission, and only them", async () => {
    await sell({ items: [item(paste)], paymentMethod: 'blik', saleStaffId: annaId }).expect(201);
    const all = await summary();
    expect(all).toMatchObject({
      totalGrosze: 12000,
      unassignedProductsGrosze: 0,
      ownerShareGrosze: 10800,
      staff: [
        {
          id: annaId,
          productsQuantity: 1,
          productsGrosze: 12000,
          totalGrosze: 12000,
          productCommissionGrosze: 1200,
          payoutGrosze: 1200,
        },
      ],
    });
    expect(await summary(anna)).toMatchObject({
      scope: 'own',
      totalGrosze: 12000,
      staff: [{ id: annaId, productCommissionGrosze: 1200 }],
    });
    const own = await read(`/reports?from=${today}&to=${today}`, anna);
    expect(own.products).toMatchObject({ totalGrosze: 12000, margin: null });
    const statement = await read(`/my-statement?month=${today.slice(0, 7)}`, anna);
    expect(statement).toMatchObject({ productsGrosze: 12000, productCommissionGrosze: 1200 });
  });

  it('refuses a price or a stock other than on the screen and writes nothing', async () => {
    const wrongPrice = await sell({
      items: [item(oil), item(paste, 1, 4, 11000)],
      paymentMethod: 'cash',
    }).expect(409);
    expect(wrongPrice.body.error.code).toBe('PRICE_CHANGED');
    const wrongStock = await sell({ items: [item(oil, 1, 5)], paymentMethod: 'cash' }).expect(409);
    expect(wrongStock.body.error.code).toBe('STOCK_CHANGED');
    await sell({ items: [item(paste, 5)], paymentMethod: 'cash' }).expect(409);
    expect([await stock(oil), await stock(paste)]).toEqual([6, 4]);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(await ctx.prisma.counterSale.count()).toBe(0);
  });

  it('sells a product that is not counted without touching its stock', async () => {
    const id = await product('Grzebień', 3000, null);
    const res = await sell({
      items: [item(id, 3, null, 3000)],
      paymentMethod: 'cash',
    }).expect(201);
    expect(res.body.lines[0].remaining).toBeNull();
    await cancel(res.body.id).expect(200);
    expect(await stock(id)).toBeNull();
    expect(await ctx.prisma.stockMovement.count({ where: { productId: id, kind: 'sale' } })).toBe(
      0,
    );
  });

  it('never sells twice when the answer was lost', async () => {
    const body = { items: [item(oil)], paymentMethod: 'cash' };
    const key = randomUUID();
    const both = await Promise.all([sell(body, owner, key), sell(body, owner, key)]);
    const again = await sell(body, owner, key).expect(201);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(new Set([...both, again].map((r) => r.body.id)).size).toBe(1);
    expect(await stock(oil)).toBe(5);
    expect(await ctx.prisma.productSale.count()).toBe(1);
    const other = await sell({ ...body, paymentMethod: 'card' }, owner, key).expect(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    await ctx.http().post(`${base}/counter-sales`).set(owner.auth).send(body).expect(400);
  });

  it('sells the last piece once to two buyers at the same moment', async () => {
    const last = await product('Ostatni', 5000, 1);
    const body = { items: [item(last, 1, 1, 5000)], paymentMethod: 'cash' };
    const results = await Promise.all([sell(body), sell(body), sell(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await stock(last)).toBe(0);
    expect(await ctx.prisma.productSale.count()).toBe(1);
  });

  it('keeps pieces put aside for clients out of the sale', async () => {
    const booked = await visit(annaId, { status: 'confirmed' });
    await ctx.prisma.productReservation.create({
      data: {
        locationId,
        appointmentId: booked.id,
        productId: paste,
        name: 'Pasta',
        quantity: 3,
        unitPriceGrosze: 12000,
      },
    });
    const list = await read('/counter-sales/products');
    expect(list.products.find((p: { id: string }) => p.id === paste).available).toBe(1);
    await sell({ items: [item(paste, 2, 1)], paymentMethod: 'cash' }).expect(409);
    await sell({ items: [item(paste, 1, 1)], paymentMethod: 'cash' }).expect(201);
  });
});

describe('cancelling', () => {
  it('returns the pieces and the money once', async () => {
    const { body } = await sell({
      items: [item(oil, 2), item(paste)],
      paymentMethod: 'cash',
      saleStaffId: annaId,
    }).expect(201);
    const results = await Promise.all([cancel(body.id), cancel(body.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results[0]!.body).toEqual(results[1]!.body);
    await cancel(body.id).expect(200);
    expect([await stock(oil), await stock(paste)]).toEqual([6, 4]);
    expect(await summary()).toMatchObject({ totalGrosze: 0, staff: [], payments: [] });
    expect((await till()).expectedCashGrosze).toBe(0);
    expect((await read(`/day-sales?date=${today}`)).sales).toEqual([]);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'counter_sale.cancelled' } })).toBe(
      1,
    );
    expect(
      await ctx.prisma.counterSale.findUniqueOrThrow({ where: { id: body.id } }),
    ).toMatchObject({ cancelledByUserId: owner.userId, cancelledAt: expect.any(Date) });
  });

  it('leaves a counted day as it was counted', async () => {
    const before = (await sell({ items: [item(oil)], paymentMethod: 'cash' }).expect(201)).body;
    await ctx
      .http()
      .put(`${base}/reports/till-close`)
      .set(owner.auth)
      .send({ date: today, countedCashGrosze: 9000 })
      .expect(200);
    const refused = await cancel(before.id).expect(409);
    expect(refused.body.error.code).toBe('DAY_CLOSED');
    expect(await stock(oil)).toBe(5);
    // Sold after the count: the count did not include it.
    const after = (await sell({ items: [item(oil, 1, 5)], paymentMethod: 'cash' }).expect(201))
      .body;
    await cancel(after.id).expect(200);
    expect(await till()).toMatchObject({ expectedCashGrosze: 9000 });
  });

  it('reminds to count a day that had only a cash sale', async () => {
    const { body } = await sell({ items: [item(oil)], paymentMethod: 'cash' }).expect(201);
    const yesterday = addDays(today, -1);
    const createdAt = new Date(zonedToInstant(yesterday, 12 * 60, tz));
    await ctx.prisma.counterSale.update({ where: { id: body.id }, data: { createdAt } });
    expect((await till()).unclosedDay).toBe(yesterday);
  });
});

describe('a specialist sells', () => {
  it('sees what is in stock and never what the salon paid', async () => {
    const text = JSON.stringify(await read('/counter-sales/products', ola));
    expect(text).toContain('Olejek');
    expect(text).not.toMatch(/purchase|cost|margin|supplier|sold/i);
  });

  it("records a sale to the street as the salon's, without commission", async () => {
    await sell({ items: [item(oil)], paymentMethod: 'cash', saleStaffId: annaId }, anna).expect(
      403,
    );
    await sell({ items: [item(oil)], paymentMethod: 'cash', saleStaffId: null }, anna).expect(403);
    const { body } = await sell({ items: [item(oil)], paymentMethod: 'cash' }, anna).expect(201);
    expect(body.sellerName).toBeNull();
    expect(await ctx.prisma.productSale.findFirstOrThrow()).toMatchObject({
      withoutStaff: true,
      saleStaffId: null,
      createdByUserId: anna.userId,
    });
    expect(await summary(anna)).toMatchObject({ totalGrosze: 0, staff: [], payments: [] });
    expect(await summary()).toMatchObject({ totalGrosze: 9000, staff: [] });
  });

  it('sees and cancels only their own sales', async () => {
    const mine = (await sell({ items: [item(oil)], paymentMethod: 'cash' }, anna)).body;
    const hers = (await sell({ items: [item(paste)], paymentMethod: 'card' }, ola)).body;
    const seen = await read(`/day-sales?date=${today}`, anna);
    expect(seen.sales.map((s: { id: string }) => s.id)).toEqual([mine.id]);
    expect(seen.totalGrosze).toBe(9000);
    expect((await read(`/day-sales?date=${today}`)).totalGrosze).toBe(21000);
    await cancel(hers.id, anna).expect(404);
    await cancel(mine.id, anna).expect(200);
    await cancel(hers.id, owner).expect(200);
  });

  it('must work in the salon now', async () => {
    await ctx.prisma.staffMember.update({ where: { id: olaId }, data: { active: false } });
    // A switched-off specialist has no access to the salon at all, as if it did not exist.
    await sell({ items: [item(oil)], paymentMethod: 'cash' }, ola).expect(404);
    await ctx.http().get(`${base}/counter-sales/products`).set(ola.auth).expect(404);
  });

  it('gets only their own clients of today, without contacts', async () => {
    const adam = await visit(annaId, { paid: true });
    await visit(olaId);
    const list = await read('/counter-sales/clients', anna);
    expect(list.visits).toEqual([
      {
        appointmentId: adam.id,
        customerId: adam.customerId,
        name: 'Adam',
        start: expect.any(String),
        serviceName: 'Combo',
        staffName: 'Anna',
        onBill: false,
      },
    ]);
    expect((await read('/counter-sales/clients')).visits).toHaveLength(2);
  });

  it('earns from the client of a paid visit, and the money lands once', async () => {
    const adam = await visit(annaId, { paid: true });
    const { body } = await sell(
      { items: [item(paste)], paymentMethod: 'cash', appointmentId: adam.id },
      anna,
    ).expect(201);
    expect(body).toMatchObject({ sellerName: 'Anna', appointmentId: null });
    // The visit was paid by card, the product in cash.
    expect(await summary()).toMatchObject({
      totalGrosze: 24000,
      staff: [{ productsGrosze: 12000, productCommissionGrosze: 1200, totalGrosze: 24000 }],
      payments: expect.arrayContaining([
        { method: 'card', amountGrosze: 12000 },
        { method: 'cash', amountGrosze: 12000 },
      ]),
    });
    expect(await till()).toMatchObject({
      expectedCashGrosze: 12000,
      otherPayments: [{ method: 'card', totalGrosze: 12000 }],
    });
    const card = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers/${adam.customerId}`)
      .set(anna.auth)
      .expect(200);
    expect(card.body.products).toMatchObject({
      purchases: [{ appointmentId: null, name: 'Pasta', quantity: 1, totalGrosze: 12000 }],
      totals: [{ currency: 'PLN', amountGrosze: 12000, quantity: 1 }],
    });
  });

  it('adds to the bill of a visit that is not paid yet', async () => {
    const adam = await visit(annaId);
    expect((await read('/counter-sales/clients', anna)).visits[0].onBill).toBe(true);
    const body = { items: [item(oil), item(paste)], paymentMethod: null, appointmentId: adam.id };
    const key = randomUUID();
    const sold = await sell(body, anna, key).expect(201);
    expect(sold.body).toMatchObject({ id: null, appointmentId: adam.id, sellerName: 'Anna' });
    expect((await sell(body, anna, key).expect(201)).body).toEqual(sold.body);
    const bill = await read(`/appointments/${adam.id}/products`, anna);
    expect(bill.totalGrosze).toBe(21000);
    expect(await ctx.prisma.counterSale.count()).toBe(0);
    // Nothing is received before the visit is paid.
    expect((await till()).expectedCashGrosze).toBe(0);
    await ctx.prisma.appointment.update({
      where: { id: adam.id },
      data: { paidAt: new Date(), paymentMethod: 'cash' },
    });
    expect((await till()).expectedCashGrosze).toBe(33000);
    const late = await sell(
      { items: [item(oil, 1, 5)], paymentMethod: null, appointmentId: adam.id },
      anna,
    ).expect(409);
    expect(late.body.error.code).toBe('VISIT_ALREADY_PAID');
  });

  it("cannot take a colleague's client, or search the clients without the right", async () => {
    const hers = await visit(olaId);
    const items = [item(oil)];
    await sell({ items, paymentMethod: 'cash', appointmentId: hers.id }, anna).expect(404);
    await sell({ items, paymentMethod: null, appointmentId: hers.id }, anna).expect(404);
    await sell({ items, paymentMethod: 'cash', customerId: hers.customerId }, anna).expect(403);
    await ctx.prisma.membership.updateMany({
      where: { userId: anna.userId },
      data: { staffAccess: 'reception' },
    });
    await sell({ items, paymentMethod: 'cash', customerId: hers.customerId }, anna).expect(201);
    expect(await ctx.prisma.productSale.findFirstOrThrow()).toMatchObject({ withoutStaff: true });
    const card = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers/${hers.customerId}`)
      .set(owner.auth)
      .expect(200);
    expect(card.body.products.purchases).toHaveLength(1);
  });
});

describe('other salons and erased clients', () => {
  it('answers 404 for foreign ids and writes nothing', async () => {
    const stranger = await signUp(ctx, 'stranger@example.com');
    const theirs = await createOrgWithLocation(ctx, stranger, 'Other');
    const other = `/v1/organizations/${theirs.orgId}/locations/${theirs.locationId}`;
    const mine = (await sell({ items: [item(oil)], paymentMethod: 'cash' }).expect(201)).body;
    const adam = await visit(annaId, { paid: true });
    const items = [item(paste)];
    await sell({ items, paymentMethod: 'cash' }, stranger).expect(404);
    await sell({ items, paymentMethod: 'cash' }, stranger, undefined, other).expect(404);
    await cancel(mine.id, stranger, other).expect(404);
    const foreign = await ctx.prisma.customer.create({
      data: { organizationId: theirs.orgId, name: 'Ewa', phone: '+48500200300' },
    });
    await sell({ items, paymentMethod: 'cash', customerId: foreign.id }).expect(404);
    const foreignStaff = await ctx.prisma.staffMember.create({
      data: { locationId: theirs.locationId, displayName: 'Obcy' },
    });
    await sell({ items, paymentMethod: 'cash', saleStaffId: foreignStaff.id }).expect(404);
    await sell(
      { items: [], paymentMethod: 'cash', appointmentId: adam.id },
      stranger,
      undefined,
      other,
    ).expect(400);
    expect(await stock(paste)).toBe(4);
    // The database refuses the link as well.
    await expect(
      ctx.prisma.counterSale.create({
        data: {
          locationId,
          paymentMethod: 'cash',
          createdByUserId: owner.userId,
          customerId: foreign.id,
        },
      }),
    ).rejects.toThrow();
  });

  it('keeps the money and forgets the person after erasing', async () => {
    const adam = await visit(annaId, { paid: true });
    const body = { items: [item(oil)], paymentMethod: 'cash', customerId: adam.customerId };
    await sell(body).expect(201);
    await ctx.prisma.customer.update({
      where: { id: adam.customerId },
      data: { anonymizedAt: new Date(), name: '—' },
    });
    await sell({ ...body, items: [item(oil, 1, 5)] }).expect(404);
    expect((await read('/counter-sales/clients')).visits).toEqual([]);
    expect(JSON.stringify(await read(`/day-sales?date=${today}`))).not.toContain('Adam');
    expect((await till()).expectedCashGrosze).toBe(9000);
  });
});

describe('N102: gift vouchers at the counter', () => {
  const code = 'ABCD2345';
  const issue = (balanceGrosze: number, extra = {}) =>
    ctx.prisma.giftVoucher.create({
      data: {
        locationId,
        code,
        amountGrosze: 20000,
        balanceGrosze,
        recipient: 'Example',
        ...extra,
      },
    });
  const charge = (extra = {}) => ({
    items: [item(oil)],
    paymentMethod: 'voucher',
    voucherCode: 'abcd-2345',
    voucherGrosze: 9000,
    ...extra,
  });
  const check = (user = owner, url = base) =>
    ctx.http().get(`${url}/counter-sales/gift-voucher-balance/${code}`).set(user.auth);
  const balance = async () => (await ctx.prisma.giftVoucher.findFirstOrThrow()).balanceGrosze;

  it('charges once even across concurrent retries, and only cancellation can refund it', async () => {
    const voucher = await issue(12000, { validUntil: new Date(today) });
    expect((await check().expect(200)).body).toEqual({
      status: 'active',
      balanceGrosze: 12000,
      validUntil: today,
    });
    const key = randomUUID();
    const [a, b] = await Promise.all([
      sell(charge(), owner, key).expect(201),
      sell(charge(), owner, key).expect(201),
    ]);
    expect(a.body).toEqual(b.body);
    expect(a.body).toMatchObject({
      paymentMethod: 'voucher',
      totalGrosze: 9000,
      voucherGrosze: 9000,
    });
    expect(a.body).not.toHaveProperty('voucherCode');
    expect(await stock(oil)).toBe(5);
    expect(await balance()).toBe(3000);
    expect(await till()).toMatchObject({ expectedCashGrosze: 0, otherPayments: [] });
    expect(await summary()).toMatchObject({
      totalGrosze: 9000,
      payments: [{ method: 'voucher', amountGrosze: 9000 }],
    });
    const use = await ctx.prisma.giftVoucherUse.findFirstOrThrow();
    expect(use).toMatchObject({
      counterSaleId: a.body.id,
      appointmentId: null,
      amountGrosze: 9000,
    });
    await ctx
      .http()
      .post(`${base}/gift-vouchers/${voucher.id}/uses/${use.id}/undo`)
      .set(owner.auth)
      .expect(409);
    expect(await balance()).toBe(3000);
    await Promise.all([cancel(a.body.id).expect(200), cancel(a.body.id).expect(200)]);
    expect(await balance()).toBe(12000);
    expect(await stock(oil)).toBe(6);
    expect(await ctx.prisma.giftVoucherUse.count({ where: { undoneAt: null } })).toBe(0);
    expect((await summary()).totalGrosze).toBe(0);
  });

  it.each(['cash', 'card', 'blik'])('only the %s remainder enters the till', async (restMethod) => {
    await issue(3001);
    const sale = (await sell(charge({ voucherGrosze: 3001, restMethod })).expect(201)).body;
    expect(sale).toMatchObject({ voucherGrosze: 3001, restMethod, totalGrosze: 9000 });
    expect(await balance()).toBe(0);
    expect(await till()).toMatchObject({
      expectedCashGrosze: restMethod === 'cash' ? 5999 : 0,
      otherPayments:
        restMethod === 'cash'
          ? []
          : [{ method: restMethod, counterSalesGrosze: 5999, totalGrosze: 5999 }],
    });
    const report = await read(`/reports?from=${today}&to=${today}`);
    expect(report.counterSales).toEqual({
      sales: 1,
      totalGrosze: 9000,
      payments: [
        { method: restMethod, amountGrosze: 5999 },
        { method: 'voucher', amountGrosze: 3001 },
      ],
    });
    expect(report.products.totalGrosze).toBe(9000);
    expect(await read(`/day-sales?date=${today}`)).toMatchObject({
      totalGrosze: 9000,
      sales: [{ voucherGrosze: 3001, paymentMethod: restMethod }],
    });
    await cancel(sale.id).expect(200);
    expect(await balance()).toBe(3001);
    expect(await till()).toMatchObject({ expectedCashGrosze: 0, otherPayments: [] });
  });

  it('keeps the full cart price and commission when only one grosz is left to pay', async () => {
    await issue(20999, { amountGrosze: 20999 });
    const body = charge({
      items: [item(oil), item(paste)],
      voucherGrosze: 20999,
      restMethod: 'cash',
      saleStaffId: annaId,
    });
    const key = randomUUID();
    await sell(body, owner, key).expect(201);
    await sell({ ...body, restMethod: 'blik' }, owner, key).expect(422);
    expect(await till()).toMatchObject({ expectedCashGrosze: 1 });
    expect(await summary()).toMatchObject({
      totalGrosze: 21000,
      staff: [{ productsGrosze: 21000, productsQuantity: 2, productCommissionGrosze: 2100 }],
    });
    const csv = await ctx
      .http()
      .get(`${base}/reports/products-csv?from=${today}&to=${today}&locale=pl`)
      .set(owner.auth)
      .expect(200);
    expect(csv.text.match(/Zapłacono kartą podarunkową \+ Gotówka/g)).toHaveLength(2);
    expect(csv.text).toContain('Razem;;;;2;;210,00');
  });

  it('rolls back a stale, expired, unknown, empty or cancelled charge with its stock', async () => {
    const { id } = await issue(8000);
    const set = (data: object) => ctx.prisma.giftVoucher.update({ where: { id }, data });
    const refused = async (reason: string) =>
      expect((await sell(charge()).expect(409)).body.error.code).toBe(reason);
    await refused('VOUCHER_BALANCE_CHANGED');
    await set({ balanceGrosze: 0 });
    await refused('VOUCHER_BALANCE_CHANGED');
    await set({ balanceGrosze: 9000, validUntil: new Date(addDays(today, -1)) });
    await refused('VOUCHER_EXPIRED');
    await set({ cancelledAt: new Date() });
    await refused('VOUCHER_CANCELLED');
    await set({ code: 'ZZZZ9999' });
    await refused('VOUCHER_BALANCE');
    expect(await balance()).toBe(9000);
    expect(await stock(oil)).toBe(6);
    expect(await ctx.prisma.counterSale.count()).toBe(0);
    expect(await ctx.prisma.giftVoucherUse.count()).toBe(0);
  });

  it('rejects invalid splits, tips and voucher data outside counter payment', async () => {
    for (const input of [
      { voucherCode: '' },
      { voucherGrosze: 0 },
      { voucherGrosze: 8000 },
      { restMethod: 'cash' },
      { voucherGrosze: 8000, restMethod: 'transfer' },
      { paymentMethod: 'card' },
      { tipGrosze: 1 },
      { paymentMethod: null, appointmentId: randomUUID() },
    ])
      await sell(charge(input)).expect(400);
  });

  it('cannot spend the same balance on two products at once', async () => {
    await issue(9000);
    const results = await Promise.all([
      sell(charge()),
      sell(charge({ items: [item(paste)], restMethod: 'card' })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await balance()).toBe(0);
    expect(await ctx.prisma.giftVoucherUse.count()).toBe(1);
    expect(await stock(oil)).toBe(results[0].status === 201 ? 5 : 6);
    expect(await stock(paste)).toBe(results[1].status === 201 ? 3 : 4);
  });

  it('leaves the sale and the stock intact if the voucher was cancelled', async () => {
    const { id } = await issue(9000);
    const sale = (await sell(charge()).expect(201)).body;
    await ctx.http().post(`${base}/gift-vouchers/${id}/cancel`).set(owner.auth).expect(200);
    expect((await cancel(sale.id).expect(409)).body.error.code).toBe('VOUCHER_CANCELLED');
    expect(await balance()).toBe(0);
    expect(await stock(oil)).toBe(5);
    expect((await summary()).totalGrosze).toBe(9000);
    expect(await ctx.prisma.giftVoucherUse.count({ where: { undoneAt: null } })).toBe(1);
  });

  it('shares the staff check limit, including direct submissions but excluding replays', async () => {
    await issue(12000);
    const key = randomUUID();
    await sell(charge(), owner, key).expect(201);
    for (let i = 0; i < 19; i++) await check().expect(200);
    await check().expect(429);
    await ctx.http().get(`${base}/gift-vouchers/code/${code}`).set(owner.auth).expect(429);
    await sell(charge()).expect(429);
    await sell(charge(), owner, key).expect(201);
    await check(anna).expect(200);
    expect(await balance()).toBe(3000);
  });

  it('uses the same sellers as other counter sales, with or without voucher issuance rights', async () => {
    await issue(12000);
    const manager = await signUp(ctx, 'manager@example.com');
    const desk = await signUp(ctx, 'desk@example.com');
    await member(manager, 'manager');
    await member(desk, 'staff', { staffAccess: 'reception' });
    await ctx.prisma.membership.updateMany({
      where: { userId: anna.userId },
      data: { permissionOverrides: { sellVouchers: true } },
    });
    for (const user of [manager, desk, anna, ola]) {
      await check(user).expect(200);
      const sale = (await sell(charge(), user).expect(201)).body;
      await cancel(sale.id, user).expect(200);
    }
    await ctx.prisma.membership.deleteMany({ where: { userId: anna.userId } });
    for (const res of [await check(anna), await sell(charge(), anna)])
      expect([403, 404]).toContain(res.status);
    expect(await balance()).toBe(12000);
  });

  it('does not accept a code from another location or expose it outside the team', async () => {
    const other = (
      await ctx
        .http()
        .post(`/v1/organizations/${orgId}/locations`)
        .set(owner.auth)
        .send({ ...LOCATION, name: 'Branch' })
        .expect(201)
    ).body;
    await issue(9000, { locationId: other.id });
    await check().expect(404);
    await sell(charge()).expect(409);
    const outsider = await signUp(ctx, 'elsewhere@example.com');
    await createOrgWithLocation(ctx, outsider, 'Elsewhere');
    for (const user of [anna, outsider]) {
      const url = `/v1/organizations/${orgId}/locations/${other.id}`;
      expect([403, 404]).toContain((await check(user, url)).status);
      expect([403, 404]).toContain((await sell(charge(), user, undefined, url)).status);
    }
    expect(await balance()).toBe(9000);
  });
});
