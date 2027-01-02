import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { at, bookInSalon, CLIENT, dayAhead, setUpSalon } from './audit-notif-helpers';
import { createTestApp, PASSWORD, resetState, type TestContext } from './helpers';
import { clientLogin } from './market-fixture';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

it('K01: reconciles a salon day by specialist, payment method and closing cash', async () => {
  await resetState(ctx);
  const salon = await setUpSalon(ctx);
  const { base, staffId: kasia, otherStaffId: ola, orgId, serviceId, owner } = salon;
  const date = dayAhead(2);
  const db = ctx.prisma;
  await db.staffMember.update({ where: { id: kasia }, data: { commissionPermille: 455 } });
  await db.staffMember.update({
    where: { id: ola },
    data: { commissionPermille: 333, productCommissionPermille: 100 },
  });
  let auth = owner.auth;
  const post = async (path: string, body: object, status = 200) =>
    (
      await ctx
        .http()
        .post(base + path)
        .set(auth)
        .send(body)
        .expect(status)
    ).body;
  const visit = (id: string, action: string, body: object, status = 200) =>
    post('/appointments/' + id + '/' + action, body, status);
  const report = async (path: string, query: object = { date }) =>
    (
      await ctx
        .http()
        .get(base + '/reports' + path)
        .query(query)
        .set(auth)
        .expect(200)
    ).body;

  // The customer brings 30 zł of bonuses and the salon has a previously sold voucher.
  const program = await db.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true, mode: 'points' },
  });
  const customer = await db.customer.create({
    data: { organizationId: orgId, name: CLIENT.name, email: CLIENT.email, phone: CLIENT.phone },
  });
  const account = await db.loyaltyAccount.create({
    data: { customerId: customer.id, programId: program.id, balance: 3000 },
  });
  const voucher = await post('/gift-vouchers', { amountGrosze: 5000 }, 201);
  const product = await post(
    '/products',
    { name: 'Serum', priceGrosze: 1501, stockQuantity: 3 },
    201,
  );
  const client = await clientLogin(ctx, CLIENT.email);
  const { body: hold } = await ctx
    .http()
    .post('/v1/public/locations/' + salon.slug + '/holds')
    .send({ staffId: kasia, serviceId, start: at(date, 10) })
    .expect(201);
  await ctx
    .http()
    .post('/v1/client/holds/' + hold.holdId + '/confirm')
    .set(client)
    .send({ ...CLIENT, holdToken: hold.holdToken, bonusGrosze: 1200 })
    .expect(200);

  const booking = await bookInSalon(ctx, salon, at(date, 11));
  const moved = await visit(booking.id, 'reschedule', {
    version: booking.version,
    start: at(date, 12),
    staffId: ola,
  });
  const cancelled = await bookInSalon(ctx, salon, at(date, 13));
  await visit(cancelled.id, 'cancel', { version: cancelled.version, reason: 'Choroba' });
  const absent = await bookInSalon(ctx, salon, at(date, 14));

  try {
    vi.setSystemTime(new Date(at(date, 18)));
    const login = await ctx
      .http()
      .post('/v1/auth/login')
      .send({ email: owner.email, password: PASSWORD })
      .expect(200);
    auth = { Authorization: 'Bearer ' + login.body.accessToken };
    await visit(absent.id, 'status', { version: absent.version, status: 'no_show' });
    const confirmed = await db.appointment.findUniqueOrThrow({ where: { id: hold.holdId } });
    const first = await visit(confirmed.id, 'status', {
      version: confirmed.version,
      status: 'completed',
    });
    expect(first.paidBonusGrosze).toBe(1200);
    await visit(confirmed.id, 'payment', {
      version: first.version,
      paid: true,
      checkout: { method: 'cash', tipGrosze: 0, totalGrosze: 6800 },
    });
    expect(await db.loyaltyAccount.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
      balance: 2140,
      reservedGrosze: 0,
    });

    const second = await visit(booking.id, 'status', {
      version: moved.version,
      status: 'completed',
    });
    const used = await post('/gift-vouchers/' + voucher.id + '/redeem', {
      appointmentId: booking.id,
      amountGrosze: 2003,
    });
    expect(used.voucher.balanceGrosze).toBe(2997);
    await visit(booking.id, 'products', { productId: product.id, quantity: 2 }, 201);
    // 80.00 - 20.03 + 2 × 15.01 + 1.07 tip.
    await visit(booking.id, 'payment', {
      version: second.version,
      paid: true,
      checkout: { method: 'card', tipGrosze: 107, payTipNow: false, totalGrosze: 9106 },
    });
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(
      1,
    );

    const day = await report('/day-summary');
    const period = await report('', { from: date, to: date });
    const till = await report('/till-close');
    const payouts = [
      {
        id: kasia,
        received: 6800,
        quantity: 0,
        noShow: 1,
        cancelledBySalon: 1,
        commissionGrosze: 3640,
        productsGrosze: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 3640,
      },
      {
        id: ola,
        received: 8999,
        quantity: 2,
        noShow: 0,
        cancelledBySalon: 0,
        commissionGrosze: 2664,
        productsGrosze: 3002,
        productCommissionGrosze: 300,
        tipsGrosze: 107,
        payoutGrosze: 3071,
      },
    ];
    expect(day.staff).toHaveLength(2);
    expect(period.staff).toHaveLength(2);
    expect(period.payouts).toHaveLength(2);
    for (const { id, received, quantity, noShow, cancelledBySalon, ...earnings } of payouts) {
      expect(day.staff).toContainEqual(
        expect.objectContaining({
          id,
          ...earnings,
          productsQuantity: quantity,
          totalGrosze: received,
          services: [expect.objectContaining({ id: serviceId, quantity: 1, amountGrosze: 8000 })],
        }),
      );
      expect(period.staff).toContainEqual(
        expect.objectContaining({
          id,
          completed: 1,
          paid: 1,
          revenueGrosze: 8000,
          noShow,
          cancelledBySalon,
          commissionGrosze: earnings.commissionGrosze,
        }),
      );
      expect(period.payouts).toContainEqual(
        expect.objectContaining({
          staffId: id,
          servicesCount: 1,
          revenueGrosze: 8000,
          ...earnings,
        }),
      );
    }
    expect(day).toMatchObject({ totalGrosze: 15799, ownerShareGrosze: 12398 });
    const payments = [
      { method: 'cash', amountGrosze: 6800 },
      { method: 'bonus', amountGrosze: 1200 },
      { method: 'voucher', amountGrosze: 2003 },
      { method: 'card', amountGrosze: 8999 },
    ];
    const net = await report('/day-net');
    expect(net.revenueGrosze).toBe(19002);
    for (const rows of [day.payments, net.payments]) {
      expect(rows).toHaveLength(4);
      expect(rows).toEqual(expect.arrayContaining(payments));
    }
    expect(period).toMatchObject({
      totals: {
        visits: 4,
        completed: 2,
        paid: 2,
        noShow: 1,
        cancelledBySalon: 1,
        revenueGrosze: 16000,
      },
      ownerEarningsGrosze: 12398,
      bonusPayment: { paid: 1, serviceGrosze: 1200, productsGrosze: 0 },
      products: { quantity: 2, totalGrosze: 3002 },
      tips: { visits: 1, totalGrosze: 107 },
      giftVouchers: { sold: 0, payments: 1, paidGrosze: 2003, activeBalanceGrosze: 2997 },
    });
    expect(till).toMatchObject({
      expectedCashGrosze: 6800,
      bonusesGrosze: 1200,
      close: null,
      otherPayments: [{ method: 'card', productsGrosze: 3002, totalGrosze: 9106 }],
    });
    await ctx
      .http()
      .put(base + '/reports/till-close')
      .set(auth)
      .send({ date, countedCashGrosze: 6800 })
      .expect(200);
    expect((await report('/till-close')).close).toMatchObject({
      expectedCashGrosze: 6800,
      countedCashGrosze: 6800,
      differenceGrosze: 0,
    });
    // The period splits services only. Products, tips and bonuses have their own rows.
    expect(period.payments).toHaveLength(3);
    expect(period.payments).toEqual(
      expect.arrayContaining([
        { method: 'cash', paid: 1, revenueGrosze: 6800 },
        { method: 'card', paid: 1, revenueGrosze: 5997 },
        { method: 'other', paid: 1, revenueGrosze: 2003 },
      ]),
    );
  } finally {
    vi.useRealTimers();
  }
}, 20000);
