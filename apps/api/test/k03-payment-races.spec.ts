import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

const post = (path: string, data: object) =>
  ctx
    .http()
    .post(salon.base + path)
    .set(salon.owner.auth)
    .send(data);

async function completed(hour: number) {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), hour));
  const day = dayAhead(-1);
  const endAt = new Date(at(day, hour, 30));
  return ctx.prisma.appointment.update({
    where: { id },
    data: {
      status: 'completed',
      startAt: new Date(at(day, hour)),
      endAt,
      blockedUntil: endAt,
      bookedInApp: true,
      createdAt: new Date(at(dayAhead(-2), hour)),
    },
  });
}

const pay = ({ id, version }: { id: string; version: number }, data: object) =>
  post('/appointments/' + id + '/payment', { version, paid: true, ...data });

async function credit(customerId: string, spendServices = true) {
  const rules = { enabled: true, cashbackPercent: 0, spendServices };
  await ctx.prisma.loyaltyProgram.upsert({
    where: { organizationId: salon.orgId },
    create: { organizationId: salon.orgId, ...rules },
    update: rules,
  });
  await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/loyalty/accounts/${customerId}/adjustments`)
    .set(salon.owner.auth)
    .send({ points: 24, reason: 'Opening balance' })
    .expect(201);
}

it('reserves the same specialist and start only once', async () => {
  const start = at(dayAhead(3), 10);
  const hold = () =>
    ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ staffId: salon.staffId, serviceId: salon.serviceId, start });
  const replies = await Promise.all([hold(), hold()]);
  expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(
    await ctx.prisma.appointment.findMany({
      where: { staffId: salon.staffId, startAt: new Date(start) },
    }),
  ).toMatchObject([{ id: replies.find((r) => r.status === 201)!.body.holdId, status: 'held' }]);
});

it('records only the winning payment method and one payment event', async () => {
  const visit = await completed(10);
  const methods = ['cash', 'card'];
  const replies = await Promise.all(methods.map((method) => pay(visit, { method })));
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  expectError(replies.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
  expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject(
    {
      paymentMethod: methods[replies.findIndex((r) => r.status === 200)],
      version: visit.version + 1,
      paidAt: expect.any(Date),
    },
  );
  expect(
    await ctx.prisma.appointmentEvent.count({ where: { appointmentId: visit.id, type: 'paid' } }),
  ).toBe(1);
});

it.each(['voucher', 'bonuses'])('only one visit spends the shared %s balance', async (kind) => {
  const visits = [await completed(10), await completed(11)];
  expect(visits[1]!.customerId).toBe(visits[0]!.customerId);
  const voucher =
    kind === 'voucher'
      ? (await post('/gift-vouchers', { amountGrosze: 8000 }).expect(201)).body
      : null;
  if (!voucher) await credit(visits[0]!.customerId!);
  const payment = voucher
    ? {
        checkout: { method: 'voucher', voucherCode: voucher.code, tipGrosze: 0, totalGrosze: 8000 },
      }
    : { method: 'cash', bonusGrosze: 2400 };
  const replies = await Promise.all(visits.map((v) => pay(v, payment)));
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  const appointmentId = visits[replies.findIndex((r) => r.status === 200)]!.id;
  expect(await ctx.prisma.appointment.findMany({ where: { paidAt: { not: null } } })).toMatchObject(
    [{ id: appointmentId }],
  );
  if (voucher) {
    expect(await ctx.prisma.giftVoucherUse.findMany()).toMatchObject([
      { appointmentId, voucherId: voucher.id, amountGrosze: 8000, undoneAt: null },
    ]);
    expect(await ctx.prisma.giftVoucher.findMany()).toMatchObject([{ balanceGrosze: 0 }]);
  } else {
    expect(
      await ctx.prisma.loyaltyTransaction.findMany({ where: { type: 'redeem' } }),
    ).toMatchObject([{ appointmentId, points: -2400, balanceAfter: 0 }]);
    expect(await ctx.prisma.loyaltyAccount.findMany()).toMatchObject([{ balance: 0 }]);
  }
});

it.each(['parallel', 'bonuses first', 'voucher first'])(
  'never covers the same product with bonuses and a voucher (%s)',
  async (order) => {
    const visit = await completed(10);
    await credit(visit.customerId!, false);
    await ctx.prisma.productSale.create({
      data: {
        appointmentId: visit.id,
        locationId: salon.locationId,
        name: 'Wax',
        quantity: 1,
        unitPriceGrosze: 3000,
      },
    });
    const amountGrosze = 11000;
    const voucher = (await post('/gift-vouchers', { amountGrosze }).expect(201)).body;
    const redeem = () =>
      post(`/gift-vouchers/${voucher.id}/redeem`, { appointmentId: visit.id, amountGrosze });
    const bonus = () => pay(visit, { method: 'cash', bonusGrosze: 2400 });
    if (order === 'parallel') {
      const replies = await Promise.all([bonus(), redeem()]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    } else if (order === 'bonuses first') {
      await bonus().expect(200);
      expectError((await redeem().expect(409)).body, 'VISIT_ALREADY_PAID');
    } else {
      await redeem().expect(200);
      expectError((await bonus().expect(409)).body, 'LOYALTY_NOT_ENOUGH');
    }
    const uses = await ctx.prisma.giftVoucherUse.count();
    const debits = await ctx.prisma.loyaltyTransaction.count({ where: { type: 'redeem' } });
    expect(uses + debits).toBe(1);
    expect(await ctx.prisma.giftVoucher.findMany()).toMatchObject([
      { balanceGrosze: uses ? 0 : amountGrosze },
    ]);
    expect(await ctx.prisma.loyaltyAccount.findMany()).toMatchObject([
      { balance: debits ? 0 : 2400 },
    ]);
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    ).toMatchObject({
      bonusProductGrosze: debits * 2400,
      paidAt: debits ? expect.any(Date) : null,
    });
  },
);

it.each(['pickup', 'counter'])(
  'takes the last piece once for two concurrent %s requests',
  async (kind) => {
    const { id: productId } = (
      await post('/products', {
        name: 'Wax',
        priceGrosze: 3000,
        stockQuantity: 1,
        inSalonShop: true,
      }).expect(201)
    ).body;
    const item = { productId, quantity: 1, unitPriceGrosze: 3000 };
    const sell = () =>
      post('/counter-sales', { items: [{ ...item, available: 1 }], paymentMethod: 'cash' }).set(
        'Idempotency-Key',
        randomUUID(),
      );
    if (kind === 'pickup') {
      const order = await ctx.prisma.shopOrder.create({
        data: {
          locationId: salon.locationId,
          tokenHash: randomUUID(),
          pickupAt: new Date(at(dayAhead(2), 10)),
          name: 'Jan',
          email: 'jan@example.com',
          locale: 'pl',
          currency: 'PLN',
          shippingGrosze: 0,
          totalGrosze: 3000,
          items: { create: { ...item, name: 'Wax' } },
        },
      });
      const deliver = () => post(`/shop/orders/${order.id}/status`, { status: 'delivered' });
      const replies = await Promise.all([deliver(), deliver()]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: order.id } }),
      ).toMatchObject({ status: 'delivered', deliveredAt: expect.any(Date) });
    } else {
      const replies = await Promise.all([sell(), sell()]);
      expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    }
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({
      stockQuantity: 0,
    });
    expect(await ctx.prisma.productSale.findMany({ where: { productId } })).toMatchObject([
      { quantity: 1, stockTaken: true },
    ]);
    expect(
      await ctx.prisma.stockMovement.findMany({ where: { productId, kind: 'sale' } }),
    ).toMatchObject([{ change: -1, quantityAfter: 0 }]);
  },
);
