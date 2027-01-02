import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import type { DaySettlement } from '../src/reports/settlement';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  PASSWORD,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * K01: one whole day of a salon through the API only, from the first booking to the closed till.
 * Every expected amount is added up here from the price list and the bills, never read back from
 * the server, and every report of the day has to show the same money.
 */

const TZ = 'Europe/Warsaw';
/** Tomorrow on a clock of our own: every hour of it is later than anything in the database. */
const DAY = addDays(localToday(Date.now(), TZ), 1);
const at = (hour: number, minute = 0) =>
  new Date(zonedToInstant(DAY, hour * 60 + minute, TZ)).toISOString();

const CUT = 8005;
const BEARD = 5137;
const WAX = { price: 3333, cost: 1201, stock: 5 };
const SHAMPOO = { price: 4599, cost: 2050, stock: 3 };
/** Percent of services and of products, in tenths: 45.5% = 455. */
const RATES = {
  adam: { service: 400, product: 100 },
  bea: { service: 455, product: 75 },
  celina: { service: null, product: 123 },
} as const;
type Name = keyof typeof RATES;

let ctx: TestContext;
let owner: SignedInUser;
let base: string, slug: string, orgId: string, locationId: string;
let cut: string, beard: string, wax: string, shampoo: string;
let staff: Record<Name, string>;
let users: Record<Name, SignedInUser>;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A session lasts 15 minutes, so everybody signs in again after the clock moved. */
async function signIn(user: SignedInUser) {
  const { body } = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email: user.email, password: PASSWORD })
    .expect(200);
  user.auth.Authorization = `Bearer ${body.accessToken}`;
}
async function clock(hour: number) {
  vi.setSystemTime(Date.parse(at(hour)));
  for (const user of [owner, ...Object.values(users)]) await signIn(user);
}

async function post(path: string, body: object, status = 200, auth = owner.auth) {
  const res = await ctx
    .http()
    .post(base + path)
    .set(auth)
    .send(body);
  expect(res.status, `${path} ${JSON.stringify(res.body.error ?? {})}`).toBe(status);
  return res;
}
const read = async (path: string, query: object = {}, auth = owner.auth) =>
  (
    await ctx
      .http()
      .get(base + path)
      .query(query)
      .set(auth)
      .expect(200)
  ).body;
const create = async (path: string, body: object) =>
  (await post(path, body, 201)).body as { id: string };

beforeEach(async () => {
  await resetState(ctx);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(at(7)) });
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  cut = (await create('/services', { name: 'Cut', durationMinutes: 30, priceGrosze: CUT })).id;
  beard = (await create('/services', { name: 'Beard', durationMinutes: 30, priceGrosze: BEARD }))
    .id;
  const stocked = async (name: string, p: typeof WAX) =>
    (
      await create('/products', {
        name,
        priceGrosze: p.price,
        purchasePriceGrosze: p.cost,
        stockQuantity: p.stock,
      })
    ).id;
  wax = await stocked('Wax', WAX);
  shampoo = await stocked('Shampoo', SHAMPOO);
  staff = {} as typeof staff;
  users = {} as typeof users;
  for (const name of ['adam', 'bea', 'celina'] as const) {
    const { id } = await create('/staff', { displayName: name, serviceIds: [cut, beard] });
    staff[name] = id;
    const interval = [{ start: '08:00', end: '20:00' }];
    await ctx
      .http()
      .put(`${base}/staff/${id}/working-hours`)
      .set(owner.auth)
      .send({ days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, intervals: interval })) })
      .expect(200);
    const rate = RATES[name];
    await ctx
      .http()
      .put(`${base}/reports/commissions/${id}`)
      .set(owner.auth)
      .send({
        commissionPercent: rate.service === null ? null : rate.service / 10,
        productCommissionPercent: rate.product / 10,
      })
      .expect(200);
    const user = await signUp(ctx, `${name}@example.com`, name);
    users[name] = user;
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role: 'staff',
        permissionOverrides: { viewOwnEarnings: true },
        locations: { create: { locationId } },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id }, data: { userId: user.userId } });
  }
  const { version } = await read('');
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({
      version,
      onlineBookingEnabled: true,
      settlementMode: 'required',
      countCash: true,
      ...LEGAL_TEXTS,
    })
    .expect(200);
});

async function book(name: Name, hour: number, serviceId: string, client: string) {
  return (
    await create('/appointments', {
      serviceId,
      staffId: staff[name],
      start: at(hour),
      customer: { name: client, phone: `+486000000${hour}` },
    })
  ).id;
}
const versionOf = async (id: string) =>
  (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } })).version;
/** A change of a visit, with the version the screen shows. */
const change = async (id: string, action: string, body: object, auth = owner.auth) =>
  post(`/appointments/${id}/${action}`, { version: await versionOf(id), ...body }, 200, auth);
const came = (id: string) => change(id, 'status', { status: 'completed' });
const pay = (id: string, checkout: object, auth = owner.auth) =>
  change(id, 'payment', { paid: true, checkout: { tipGrosze: 0, ...checkout } }, auth);
const sell = (id: string, productId: string, quantity: number) =>
  post(`/appointments/${id}/products`, { productId, quantity }, 201);

async function inApp(email: string) {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)!.text.match(/\b\d{6}\b/)![0];
  const { body } = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  const auth = { Authorization: `Bearer ${body.token}` };
  return async (name: Name, hour: number, phone: string, extra: object = {}) => {
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId: cut, staffId: staff[name], start: at(hour) })
      .expect(201);
    const { holdId, holdToken } = hold.body;
    await ctx
      .http()
      .post(`/v1/client/holds/${holdId}/confirm`)
      .set(auth)
      .send({ holdToken, name: email, phone, locale: 'pl', acceptTerms: true, ...extra })
      .expect(200);
    return holdId as string;
  };
}

const percent = (grosze: number, permille: number | null) =>
  Math.round((grosze * (permille ?? 0)) / 1000);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const byMethod = (rows: { method: string; amountGrosze: number }[]) =>
  Object.fromEntries(rows.map((r) => [r.method, r.amountGrosze]));

it('a whole day adds up to the grosz in every report, for everybody and for the till', async () => {
  // ── 7:00 – the bookings ──
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({
      version: 0,
      enabled: true,
      cashbackPercent: 5,
      spendPercent: 30,
      minimumBalanceGrosze: 0,
    })
    .expect(200);
  await create('/promo-codes', {
    code: 'DZIEN10',
    percent: 10,
    amountGrosze: null,
    serviceIds: [],
    validUntil: null,
  });
  const cashCut = await book('adam', 9, cut, 'Jan');
  const moved = await book('adam', 10, beard, 'Piotr');
  const cancelled = await book('bea', 12, cut, 'Marek');
  const missed = await book('adam', 13, cut, 'Tomek');
  const byVoucher = await book('bea', 14, cut, 'Ola');
  const partVoucher = await book('adam', 15, beard, 'Ewa');
  const mixed = await book('celina', 17, cut, 'Iga');
  const repaid = await book('celina', 18, beard, 'Lena');

  const basia = await inApp('basia@example.com');
  // The first booking makes her card, which gets 50.00 of bonuses; she then books with 20.00.
  const first = await basia('bea', 8, '+48600100201');
  const { customerId: basiaId } = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: first },
  });
  await change(first, 'cancel', { reason: 'Inna godzina' });
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/loyalty/accounts/${basiaId}/adjustments`)
    .set(owner.auth)
    .send({ points: 50, reason: 'Na start' })
    .expect(201);
  const withBonus = await basia('bea', 16, '+48600100201', { bonusGrosze: 2000 });
  const anna = await inApp('anna@example.com');
  const withPromo = await anna('adam', 16, '+48600100202', { promoCode: { code: 'DZIEN10' } });

  await change(moved, 'reschedule', { start: at(11), staffId: staff.bea });
  await change(cancelled, 'cancel', { reason: 'Klient zadzwonił' });

  // ── 19:00 – the visits are over, the clients pay ──
  await clock(19);
  await change(missed, 'status', { status: 'no_show' });
  const took = [cashCut, moved, byVoucher, partVoucher, withBonus, withPromo, mixed, repaid];
  for (const id of took) await came(id);

  await pay(cashCut, { method: 'cash', tipGrosze: 1000, totalGrosze: CUT + 1000 });
  await pay(moved, {
    method: 'card',
    tipGrosze: 777,
    payTipNow: true,
    totalGrosze: BEARD + 777,
  });
  // 200.00 sold for cash pays the cut and two waxes; what is left goes to another visit.
  const voucher = (
    await post('/gift-vouchers', { amountGrosze: 20_000, paymentMethod: 'cash' }, 201)
  ).body as { id: string; code: string };
  await sell(byVoucher, wax, 2);
  const voucherBill = CUT + 2 * WAX.price;
  await pay(byVoucher, {
    method: 'voucher',
    voucherCode: voucher.code,
    voucherGrosze: voucherBill,
    totalGrosze: voucherBill,
  });
  const voucherRest = 20_000 - voucherBill;
  const voucherBalance = async () => (await read(`/gift-vouchers/${voucher.id}`)).voucher;
  expect(await voucherBalance()).toMatchObject({ balanceGrosze: voucherRest });
  // The rest is more than the beard, so it pays for a part of the shampoo too.
  await sell(partVoucher, shampoo, 1);
  await post(`/gift-vouchers/${voucher.id}/redeem`, {
    amountGrosze: voucherRest,
    appointmentId: partVoucher,
  });
  expect(voucherRest).toBeGreaterThan(BEARD);
  const partCash = BEARD + SHAMPOO.price - voucherRest;
  await pay(partVoucher, { method: 'cash', totalGrosze: partCash });
  expect(await voucherBalance()).toMatchObject({ balanceGrosze: 0 });

  const bonusCash = CUT - 2000;
  await pay(withBonus, { method: 'cash', totalGrosze: bonusCash });
  const promoDiscount = Math.floor(CUT / 10);
  const promoBlik = CUT - promoDiscount;
  await pay(withPromo, {
    method: 'blik',
    tipGrosze: 500,
    payTipNow: false,
    totalGrosze: promoBlik + 500,
  });
  await pay(mixed, { method: 'mixed', cashGrosze: 3000, totalGrosze: CUT });
  // Taken as cash by mistake, given back and taken by card.
  await pay(repaid, { method: 'cash', totalGrosze: BEARD });
  await change(repaid, 'payment', { paid: false });
  // Nobody closes the till while a visit is not settled.
  const fiscal = (services: number, products: number) => ({
    totalGrosze: services + products,
    servicesGrosze: services,
    productsGrosze: products,
  });
  const close = (countedCashGrosze: number, report: object) =>
    ctx
      .http()
      .put(`${base}/reports/till-close`)
      .set(owner.auth)
      .send({ date: DAY, countedCashGrosze, fiscal: report });
  expectError((await close(1, fiscal(1, 0)).expect(409)).body, 'SETTLEMENT_PENDING');
  await pay(repaid, { method: 'card', totalGrosze: BEARD });

  // Two sales without a visit: one credited to Celina, one the salon's.
  const counter = (productId: string, price: number, available: number, more: object) =>
    ctx
      .http()
      .post(`${base}/counter-sales`)
      .set(owner.auth)
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId, quantity: 1, unitPriceGrosze: price, available }], ...more })
      .expect(201);
  await counter(wax, WAX.price, WAX.stock - 2, {
    paymentMethod: 'cash',
    saleStaffId: staff.celina,
  });
  await counter(shampoo, SHAMPOO.price, SHAMPOO.stock - 1, { paymentMethod: 'card' });

  // ── What the day brought, added up by hand ──
  const services = {
    adam: CUT + BEARD + promoBlik,
    bea: BEARD + CUT + CUT,
    celina: CUT + BEARD,
  };
  const products = { adam: SHAMPOO.price, bea: 2 * WAX.price, celina: WAX.price };
  /** What the client gave at the visits: without vouchers, bonuses and tips. */
  const cash = CUT + partCash + bonusCash + 3000;
  const card = BEARD + (CUT - 3000) + BEARD;
  const revenue = sum(Object.values(services)) + sum(Object.values(products)) + SHAMPOO.price;
  const methods = {
    cash: cash + WAX.price,
    card: card + SHAMPOO.price,
    blik: promoBlik,
    voucher: 20_000,
    bonus: 2000,
  };
  expect(sum(Object.values(methods))).toBe(revenue);
  /** Tips of this day still owed: cash went straight to the hand, 7.77 out of the till. */
  const owedTips = { adam: 500, bea: 0, celina: 0 };
  const allTips = { adam: 1500, bea: 777, celina: 0 };
  const names = ['adam', 'bea', 'celina'] as const;
  const wages = Object.fromEntries(
    names.map((name) => {
      const service = percent(services[name], RATES[name].service);
      const product = percent(products[name], RATES[name].product);
      return [name, { service, product, payout: service + product + owedTips[name] }];
    }),
  ) as Record<Name, { service: number; product: number; payout: number }>;
  const commissions = sum(names.map((name) => wages[name].service + wages[name].product));

  // ── Every report of the day ──
  const date = { date: DAY };
  const range = { from: DAY, to: DAY };
  const summary = await read('/reports/day-summary', date);
  expect(byMethod(summary.payments)).toEqual(methods);
  // The money received: without what was paid before, with vouchers and bonuses.
  expect(summary.totalGrosze).toBe(methods.cash + methods.card + methods.blik);
  expect(summary.ownerShareGrosze).toBe(revenue - commissions);

  const day = await read('/reports/day-report', date);
  expect(day).toMatchObject({ revenueGrosze: revenue, commissionGrosze: commissions });
  expect(byMethod(day.payments)).toEqual(methods);
  expect(day.sale.revenueGrosze).toBe(SHAMPOO.price);

  const net = await read('/reports/day-net', date);
  const cost = 3 * WAX.cost + 2 * SHAMPOO.cost;
  expect(net).toMatchObject({
    revenueGrosze: revenue,
    commissionGrosze: commissions,
    purchaseCostGrosze: cost,
    netGrosze: revenue - commissions - cost,
    tipsGrosze: 2277,
    vouchersSoldGrosze: 20_000,
  });

  const report = await read('/reports', range);
  expect(report.totals).toMatchObject({
    completed: 8,
    paid: 8,
    noShow: 1,
    cancelledBySalon: 2,
    revenueGrosze: sum(Object.values(services)),
    discountGrosze: promoDiscount,
  });
  expect(report.ownerEarningsGrosze).toBe(revenue - commissions);
  // "Sposoby płatności" is about the services only; a voucher is "other" there.
  expect(
    Object.fromEntries(
      report.payments.map((p: { method: string; paid: number; revenueGrosze: number }) => [
        p.method,
        [p.paid, p.revenueGrosze],
      ]),
    ),
  ).toEqual({
    cash: [3, CUT + bonusCash + 3000],
    card: [3, card],
    blik: [1, promoBlik],
    other: [2, CUT + BEARD],
  });
  expect(report.bonusPayment).toMatchObject({ serviceGrosze: 2000, productsGrosze: 0 });
  expect(report.tips.totalGrosze).toBe(2277);

  for (const name of names) {
    const wage = wages[name];
    const own = {
      commissionGrosze: wage.service,
      productsGrosze: products[name],
      productCommissionGrosze: wage.product,
      payoutGrosze: wage.payout,
    };
    const find = <T extends { id?: string; staffId?: string }>(rows: T[]) =>
      rows.find((row) => (row.id ?? row.staffId) === staff[name]);
    expect(find(summary.staff), name).toMatchObject({ ...own, tipsGrosze: allTips[name] });
    expect(find(report.payouts), name).toMatchObject({
      ...own,
      revenueGrosze: services[name],
      tipsGrosze: owedTips[name],
    });
    expect(find(day.staff), name).toMatchObject({
      revenueGrosze: services[name] + products[name],
      serviceCommissionGrosze: wage.service,
      productCommissionGrosze: wage.product,
    });
    // The specialists see the same amounts about themselves, and only about themselves.
    const auth = users[name].auth;
    const mine = await read('/reports/day-summary', date, auth);
    expect(mine.staff).toEqual([find(summary.staff)]);
    expect((await read('/reports', range, auth)).payouts).toEqual([find(report.payouts)]);
  }

  // ── The shifts and the till ──
  const settlement: DaySettlement = await read('/reports/settlement', date);
  const shift = (name: Name) => settlement.staff.find((s) => s.id === staff[name]);
  expect(shift('adam')).toMatchObject({
    cashGrosze: CUT + partCash,
    cardGrosze: promoBlik,
    tipsOutGrosze: 0,
    settled: true,
  });
  expect(shift('bea')).toMatchObject({
    cashGrosze: bonusCash,
    cardGrosze: BEARD,
    tipsOutGrosze: 777,
    settled: true,
  });
  expect(shift('celina')).toMatchObject({
    cashGrosze: 3000,
    cardGrosze: CUT - 3000 + BEARD,
    settled: true,
  });
  // What the cash register printed: all but vouchers and bonuses.
  const productsPaid = partCash + WAX.price + SHAMPOO.price;
  expect(settlement).toMatchObject({
    productsGrosze: productsPaid,
    servicesGrosze: methods.cash + methods.card + methods.blik - productsPaid,
  });

  const expected = methods.cash + 20_000 - 777;
  const till = await read('/reports/till-close', date);
  expect(till).toMatchObject({ expectedCashGrosze: expected, bonusesGrosze: 2000 });
  const other = Object.fromEntries(
    till.otherPayments.map((p: { method: string; totalGrosze: number }) => [
      p.method,
      p.totalGrosze,
    ]),
  );
  expect(other).toEqual({ card: methods.card + 777, blik: promoBlik + 500 });
  const closed = await close(
    expected - 100,
    fiscal(settlement.servicesGrosze, settlement.productsGrosze),
  ).expect(200);
  expect(closed.body.close).toMatchObject({
    expectedCashGrosze: expected,
    differenceGrosze: -100,
  });

  // ── The shelf and the bonuses ──
  const left = await ctx.prisma.product.findMany({ select: { id: true, stockQuantity: true } });
  expect(new Map(left.map((p) => [p.id, p.stockQuantity]))).toEqual(
    new Map([
      [wax, WAX.stock - 3],
      [shampoo, SHAMPOO.stock - 2],
    ]),
  );
  const accounts = await ctx.prisma.loyaltyAccount.findMany({
    include: { customer: { select: { email: true } } },
  });
  expect(
    Object.fromEntries(accounts.map((a) => [a.customer.email, [a.balance, a.reservedGrosze]])),
  ).toEqual({
    // 5% of what the clients paid themselves, rounded down.
    'basia@example.com': [5000 - 2000 + Math.floor((bonusCash * 5) / 100), 0],
    'anna@example.com': [Math.floor((promoBlik * 5) / 100), 0],
  });
});

/** A beard and a shampoo, 97.36 together, after the visit. */
async function bill() {
  const id = await book('bea', 10, beard, 'Ewa');
  await clock(19);
  await came(id);
  await sell(id, shampoo, 1);
  return id;
}
const note = async (appointmentId: string, amountGrosze: number) => {
  const { id } = (await post('/gift-vouchers', { amountGrosze }, 201)).body;
  await post(`/gift-vouchers/${id}/redeem`, { amountGrosze, appointmentId });
};

it('a voucher for a part of the service, the rest in cash and by card', async () => {
  const id = await bill();
  await note(id, 5000);
  await pay(id, { method: 'mixed', cashGrosze: 3000, totalGrosze: BEARD + SHAMPOO.price - 5000 });
  const summary = await read('/reports/day-summary', { date: DAY });
  expect(byMethod(summary.payments)).toEqual({ voucher: 5000, cash: 3000, card: 1736 });
  const { payments } = await read('/reports', { from: DAY, to: DAY });
  // Of the 51.37 for the beard the voucher paid 50.00, and the cash comes first.
  expect(payments).toEqual([
    { method: 'other', paid: 1, revenueGrosze: 5000 },
    { method: 'cash', paid: 1, revenueGrosze: 137 },
  ]);
});

it('bonuses never take more than the voucher left to pay', async () => {
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({ version: 0, enabled: true, spendPercent: 30, minimumBalanceGrosze: 0 })
    .expect(200);
  const id = await bill();
  const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/loyalty/accounts/${customerId}/adjustments`)
    .set(owner.auth)
    .send({ points: 50, reason: 'Na start' })
    .expect(201);
  await note(id, 9000);
  const left = BEARD + SHAMPOO.price - 9000;
  const withBonuses = async (bonusGrosze: number) =>
    ctx
      .http()
      .post(`${base}/appointments/${id}/payment`)
      .set(owner.auth)
      .send({ version: await versionOf(id), paid: true, method: 'cash', bonusGrosze });
  const refused = await withBonuses(left + 1);
  expect(refused.status).toBe(409);
  expectError(refused.body, 'LOYALTY_NOT_ENOUGH');
  expect((await withBonuses(left)).status).toBe(200);
  const summary = await read('/reports/day-summary', { date: DAY });
  expect(byMethod(summary.payments)).toEqual({ voucher: 9000, bonus: left });
  expect(await ctx.prisma.loyaltyAccount.findFirst()).toMatchObject({ balance: 5000 - left });
});

it('N117: the owner reconciles five tenders after refunding a cash sale', async () => {
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({ version: 0, enabled: true, spendPercent: 30, minimumBalanceGrosze: 0 })
    .expect(200);
  const cashVisit = await book('adam', 10, cut, 'Ada');
  const cardVisit = await book('adam', 11, cut, 'Leon');
  const blikVisit = await book('adam', 12, beard, 'Jan');
  const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: cardVisit },
  });
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/loyalty/accounts/${customerId}/adjustments`)
    .set(owner.auth)
    .send({ points: 50, reason: 'Na start' })
    .expect(201);

  await clock(19);
  for (const id of [cashVisit, cardVisit, blikVisit]) await came(id);
  const voucher = 2003;
  const bonus = 1201;
  const cash = CUT - voucher;
  const card = CUT - bonus;
  const blik = BEARD;
  await note(cashVisit, voucher);
  await pay(cashVisit, { method: 'cash', totalGrosze: cash });
  await change(cardVisit, 'payment', { paid: true, method: 'card', bonusGrosze: bonus });
  await pay(blikVisit, { method: 'blik', totalGrosze: blik });

  const sale = await ctx
    .http()
    .post(base + '/counter-sales')
    .set(owner.auth)
    .set('Idempotency-Key', randomUUID())
    .send({
      paymentMethod: 'cash',
      items: [{ productId: wax, quantity: 1, unitPriceGrosze: WAX.price, available: WAX.stock }],
    })
    .expect(201);
  const date = { date: DAY };
  const till = () => read('/reports/till-close', date);
  const day = () => read('/reports/day-report', date);
  const gross = 2 * CUT + BEARD;
  expect((await till()).expectedCashGrosze).toBe(cash + WAX.price);
  expect((await day()).revenueGrosze).toBe(gross + WAX.price);
  await post('/counter-sales/' + sale.body.id + '/cancel', {});

  const report = await day();
  expect(report.revenueGrosze).toBe(gross);
  expect(report.payments).toHaveLength(5);
  expect(byMethod(report.payments)).toEqual({ cash, card, blik, voucher, bonus });
  const received = cash + card + blik;
  expect((await read('/reports/day-summary', date)).totalGrosze).toBe(received);
  const openTill = await till();
  expect(openTill.otherPayments).toHaveLength(2);
  expect(openTill).toMatchObject({
    expectedCashGrosze: cash,
    bonusesGrosze: bonus,
    visitsVoucherGrosze: voucher,
    otherPayments: expect.arrayContaining([
      expect.objectContaining({ method: 'card', totalGrosze: card }),
      expect.objectContaining({ method: 'blik', totalGrosze: blik }),
    ]),
  });
  await ctx
    .http()
    .put(base + '/reports/till-close')
    .set(owner.auth)
    .send({
      ...date,
      countedCashGrosze: cash,
      nonCashChecked: true,
      fiscal: { totalGrosze: received, servicesGrosze: received, productsGrosze: 0 },
    })
    .expect(200);
  expect((await till()).close).toMatchObject({
    expectedCashGrosze: cash,
    countedCashGrosze: cash,
    differenceGrosze: 0,
    fiscal: { totalGrosze: received, servicesGrosze: received, productsGrosze: 0 },
    nonCashChecked: true,
  });
});
