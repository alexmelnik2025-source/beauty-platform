import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { registeredResponseSchema } from '../src/common/openapi';
import type { Prisma } from '../src/generated/prisma/client';
import { allocate } from '../src/reports/day-net';
import { servicePay } from '../src/reports/rate-steps';
import { vatOf } from '../src/reports/vat';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';

let ctx: TestContext, owner: SignedInUser;
let orgId: string, locationId: string, base: string, serviceId: string;
let ilian: string, nazar: string;
const tz = 'Europe/Warsaw';
const today = localToday(Date.now(), tz);
const yesterday = addDays(today, -1);
const PL = { vatPayer: true, serviceVatPercent: 8, productVatPercent: 23 };
const NET = { serviceCommissionBase: 'net', productCommissionBase: 'net' };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(base + '/services')
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10800 })
    .expect(201);
  serviceId = service.body.id;
  [ilian, nazar] = (await Promise.all([person('Ilian'), person('Nazar')])) as [string, string];
});

const person = async (displayName: string) =>
  (
    await ctx.prisma.staffMember.create({
      data: { locationId, displayName, commissionPermille: 400, productCommissionPermille: 100 },
    })
  ).id;

type Sale = { price: number; cost?: number | null; quantity?: number; without?: boolean };
async function visit(
  staffId: string,
  index: number,
  data: Partial<Prisma.AppointmentUncheckedCreateInput> & { sales?: Sale[]; date?: string } = {},
) {
  const { sales = [], date = today, ...rest } = data;
  const startAt = new Date(zonedToInstant(date, 8 * 60 + index * 30, tz));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10800,
      paidAt: endAt,
      paymentMethod: 'card',
      productSales: {
        create: sales.map((sale) => ({
          locationId,
          name: 'Glina do stylizacji',
          quantity: sale.quantity ?? 1,
          unitPriceGrosze: sale.price,
          unitCostGrosze: sale.cost ?? null,
          withoutStaff: sale.without ?? false,
        })),
      },
      ...rest,
    },
  });
}

const get = async (path: string, query: object = {}, auth = owner.auth) => {
  const res = await ctx.http().get(`${base}/reports/${path}`).query(query).set(auth).expect(200);
  return path.endsWith('csv') ? res.text : res.body;
};
const set = (body: object, auth = owner.auth) =>
  ctx.http().put(`${base}/reports/vat-settings`).set(auth).send(body);
const summaryOf = (date = today, auth = owner.auth) =>
  get('day-summary', { date, withSteps: 1 }, auth);
/** Moves every saved change `days` into the past, as if it was made then. */
async function madeEarlier(days: number) {
  const rows = await ctx.prisma.vatSetting.findMany({
    where: { locationId, fromDate: { gt: new Date('1970-01-01') } },
    orderBy: { fromDate: 'asc' },
  });
  for (const { fromDate } of rows)
    await ctx.prisma.vatSetting.update({
      where: { locationId_fromDate: { locationId, fromDate } },
      data: { fromDate: new Date(+fromDate - days * 86_400_000) },
    });
}

type Row = { method: string; amountGrosze: number; totalGrosze: number };
const sum = (values: (number | null)[]) => values.reduce<number>((a, b) => a + (b ?? 0), 0);
/** The day, after checking that its details add up and agree with the day summary. */
async function netOf(date = today) {
  const net = await get('day-net', { date });
  expect(registeredResponseSchema('DayNet').safeParse(net).error?.issues ?? []).toEqual([]);
  for (const c of [net.services, net.products]) {
    for (const field of [
      'grossGrosze',
      'vatGrosze',
      'withoutVatGrosze',
      'commissionGrosze',
      'purchaseCostGrosze',
    ])
      expect(sum(c.lines.map((l: Record<string, number>) => l[field]))).toBe(c[field] ?? 0);
    expect(sum(c.lines.map((l: { netGrosze: number }) => l.netGrosze)) - c.monthTopUpGrosze).toBe(
      c.netGrosze,
    );
  }
  expect(sum(net.payments.map((p: { amountGrosze: number }) => p.amountGrosze))).toBe(
    net.revenueGrosze,
  );
  expect(net.netGrosze).toBe(
    net.revenueGrosze -
      (net.vatGrosze ?? 0) -
      net.commissionGrosze -
      net.monthTopUpGrosze -
      net.purchaseCostGrosze,
  );
  expect(net.netGrosze).toBe(net.services.netGrosze + net.products.netGrosze);
  const summary = await summaryOf(date);
  expect(net.revenueGrosze - net.commissionGrosze - net.monthTopUpGrosze).toBe(
    summary.ownerShareGrosze,
  );
  return net;
}

describe('the arithmetic', () => {
  it('takes the VAT out of a price and splits a rounded amount to the grosz', () => {
    expect(vatOf(15000, 230)).toBe(2805);
    expect(vatOf(216000, 80)).toBe(16000);
    expect(vatOf(15000, 0)).toBe(0);
    expect(allocate(1001, [1, 1, 1])).toEqual([334, 334, 333]);
    expect(allocate(1500, [15000 * 100])).toEqual([1500]);
    expect(allocate(0, [0, 0])).toEqual([0, 0]);
    expect(sum(allocate(7777, [10.1, 333.3, 0, 7]))).toBe(7777);
  });

  it('counts the steps by full prices and pays from the amount without VAT', () => {
    const steps = (wholeMonth: boolean) => [
      { fromGrosze: 0, permille: 400, wholeMonth },
      { fromGrosze: 16200, permille: 500, wholeMonth },
    ];
    const cut = { gross: 10800, base: 10000 };
    // 200 zł without VAT alone would reach the threshold later than 216 zł does.
    expect(servicePay(steps(true), [], [cut])).toMatchObject({ permille: 400, commission: 4000 });
    expect(servicePay(steps(true), [cut], [cut])).toEqual({
      permille: 500,
      commission: 6000,
      topUp: 1000,
    });
    // Half of the second visit is above the threshold: 50 × 40% + 50 × 50%.
    expect(servicePay(steps(false), [cut], [cut])).toEqual({
      permille: 500,
      commission: 4500,
      topUp: 0,
    });
  });
});

describe('the net of a day', () => {
  it('gives the figures of the approved picture', async () => {
    await set(PL).expect(200);
    for (let i = 0; i < 20; i++)
      await visit(i < 10 ? ilian : nazar, i % 10, {
        ...(i >= 12 ? { paymentMethod: 'cash' } : {}),
        ...(i === 0 ? { tipGrosze: 4000, splitCashGrosze: 1100 } : {}),
        ...(i === 1 ? { sales: [{ price: 15000, cost: 6000 }] } : {}),
        ...(i === 2 ? { sales: [{ price: 46500, cost: 24000 }] } : {}),
      });
    const net = await netOf();
    expect(net).toMatchObject({
      currency: 'PLN',
      vatConfigured: true,
      vatPayer: true,
      netGrosze: 127450,
      revenueGrosze: 277500,
      payments: [
        { method: 'card', amountGrosze: 190000 },
        { method: 'cash', amountGrosze: 87500 },
      ],
      vatGrosze: 27500,
      commissionGrosze: 92550,
      monthTopUpGrosze: 0,
      purchaseCostGrosze: 30000,
      productsWithoutCost: 0,
      tipsGrosze: 4000,
      vouchersSoldGrosze: 0,
      deliveryFeesGrosze: 0,
      services: {
        grossGrosze: 216000,
        vatPercent: 8,
        vatGrosze: 16000,
        withoutVatGrosze: 200000,
        commissionBase: 'gross',
        commissionPercent: 40,
        commissionGrosze: 86400,
        netGrosze: 113600,
      },
      products: {
        grossGrosze: 61500,
        vatPercent: 23,
        vatGrosze: 11500,
        commissionPercent: 10,
        commissionGrosze: 6150,
        purchaseCostGrosze: 30000,
        netGrosze: 13850,
      },
    });
    expect(net.products.lines).toHaveLength(2);
    expect(net.products.lines[1]).toMatchObject({
      name: 'Glina do stylizacji',
      quantity: 1,
      time: '08:30',
      staffName: 'Ilian',
      methods: ['card'],
      grossGrosze: 15000,
      vatGrosze: 2805,
      withoutVatGrosze: 12195,
      commissionPercent: 10,
      commissionGrosze: 1500,
      purchaseCostGrosze: 6000,
      netGrosze: 4695,
    });
    expect(net.services.lines[0].time).toBe('12:30');
    const last = net.services.lines.find((l: { staffName: string }) => l.staffName === 'Nazar');
    expect(last).toMatchObject({
      name: 'Strzyżenie',
      time: '12:30',
      methods: ['cash'],
      grossGrosze: 10800,
      vatGrosze: 800,
      commissionPercent: 40,
      commissionGrosze: 4320,
      purchaseCostGrosze: null,
      netGrosze: 5680,
    });
    const split = net.services.lines.filter((l: { methods: string[] }) => l.methods.length > 1);
    expect(split).toMatchObject([{ time: '08:00', methods: ['card', 'cash'] }]);
  });

  it('guesses no VAT before it is set, and has none for a salon that does not pay it', async () => {
    await visit(ilian, 0, { sales: [{ price: 15000, cost: 6000 }] });
    const unset = await netOf();
    const none = { vatPercent: null, vatGrosze: null, withoutVatGrosze: null };
    const amounts = {
      vatGrosze: null,
      netGrosze: 25800 - 4320 - 1500 - 6000,
      services: none,
      products: none,
    };
    expect(unset).toMatchObject({ vatConfigured: false, vatPayer: null, ...amounts });
    // Without VAT there is nothing to take the percent from but the price.
    await set({ vatPayer: false, ...NET }).expect(200);
    expect(await netOf()).toMatchObject({
      vatConfigured: true,
      vatPayer: false,
      ...amounts,
      services: { ...none, commissionBase: 'gross' },
    });
  });

  it('adds up to the grosz with sales by nobody, unknown costs, prepaid visits, orders and rates', async () => {
    await set(PL).expect(200);
    await ctx.prisma.staffMember.update({
      where: { id: ilian },
      data: { commissionPermille: 333, productCommissionPermille: 77 },
    });
    await ctx.prisma.staffMember.update({
      where: { id: nazar },
      data: { commissionPermille: null },
    });
    await visit(ilian, 0, { priceGrosze: 9999, sales: [{ price: 3333, quantity: 2 }] });
    await visit(ilian, 1, { priceGrosze: 7777, discountGrosze: 1, sales: [{ price: 101 }] });
    await visit(ilian, 2, {
      priceGrosze: 5555,
      bonusServiceGrosze: 555,
      sales: [{ price: 7001, cost: 1000, without: true }],
    });
    await visit(nazar, 3, { checkoutMethod: 'voucher', paymentMethod: null });
    await visit(nazar, 4, { discountGrosze: 10800 });
    await visit(nazar, 5, { paymentMethod: null });
    const product = await ctx.prisma.product.create({
      data: {
        locationId,
        name: 'Pomada',
        priceGrosze: 5735,
        stockQuantity: 10,
        purchasePriceGrosze: 2000,
        country: 'PL',
        currency: 'PLN',
      },
    });
    const { id } = await ctx.prisma.shopOrder.create({
      data: {
        locationId,
        tokenHash: crypto.randomUUID(),
        status: 'shipped',
        name: 'Anna',
        email: 'client@example.org',
        locale: 'pl',
        currency: 'PLN',
        shippingGrosze: 1500,
        totalGrosze: 12970,
        items: {
          create: { productId: product.id, name: 'Pomada', unitPriceGrosze: 5735, quantity: 2 },
        },
      },
    });
    await ctx
      .http()
      .post(`${base}/shop/orders/${id}/status`)
      .set(owner.auth)
      .send({ status: 'delivered' })
      .expect(200);
    for (const cancelledAt of [null, new Date()])
      await ctx.prisma.giftVoucher.create({
        data: {
          locationId,
          code: cancelledAt ? 'AAAAAAAA' : 'BBBBBBBB',
          amountGrosze: 20000,
          balanceGrosze: 20000,
          paymentMethod: 'cash',
          cancelledAt,
        },
      });

    const net = await netOf();
    expect(net).toMatchObject({
      productsWithoutCost: 3,
      purchaseCostGrosze: 1000 + 4000,
      vouchersSoldGrosze: 20000,
      deliveryFeesGrosze: 1500,
      services: { commissionPercent: null },
      products: { grossGrosze: 6666 + 101 + 7001 + 11470, commissionPercent: null },
    });
    expect(Object.fromEntries(net.payments.map((p: Row) => [p.method, p.amountGrosze]))).toEqual({
      card: 9999 + 6666 + 7776 + 101 + 5000 + 7001,
      other: 11470,
      voucher: 10800,
      unknown: 10800,
      bonus: 555,
    });
    expect(net.payments.at(-1).method).toBe('unknown');
    const order = net.products.lines.find((l: { name: string }) => l.name === 'Pomada');
    expect(order).toMatchObject({
      staffName: null,
      commissionPercent: null,
      commissionGrosze: 0,
      methods: ['other'],
      purchaseCostGrosze: 4000,
    });
    // With the delivery and the vouchers, the owner has the till of the day.
    const till = await get('till-close', { date: today });
    const received = net.payments
      .filter((p: Row) => !['voucher', 'bonus', 'unknown'].includes(p.method))
      .map((p: Row) => p.amountGrosze);
    expect(sum(received) + net.vouchersSoldGrosze + net.deliveryFeesGrosze).toBe(
      till.vouchersCashGrosze +
        till.visitsCashGrosze +
        sum(till.otherPayments.map((p: Row) => p.totalGrosze)),
    );
  });
});

describe('the settings', () => {
  it('prefills Poland only, checks the rates and is written in the journal without values', async () => {
    const url = 'vat-settings';
    const empty = {
      configured: false,
      vatPayer: null,
      serviceVatPercent: 8,
      productVatPercent: 23,
      serviceCommissionBase: 'gross',
      productCommissionBase: 'gross',
      firstDay: true,
    };
    expect(await get(url)).toEqual(empty);
    await ctx.prisma.location.update({ where: { id: locationId }, data: { country: 'DE' } });
    expect(await get(url)).toEqual({ ...empty, serviceVatPercent: null, productVatPercent: null });
    for (const bad of [
      {},
      { vatPayer: true },
      { vatPayer: true, serviceVatPercent: 8 },
      { ...PL, serviceVatPercent: 101 },
      { ...PL, serviceVatPercent: -1 },
      { ...PL, serviceVatPercent: 8.25 },
      { ...PL, serviceCommissionBase: 'half' },
      { ...PL, extra: 1 },
    ])
      await set(bad).expect(400);
    expect(await get(url)).toMatchObject({ configured: false });

    const saved = await set({ ...PL, serviceVatPercent: 8.1 }).expect(200);
    expect(saved.body).toEqual({
      ...empty,
      configured: true,
      vatPayer: true,
      serviceVatPercent: 8.1,
      firstDay: true,
    });
    expect(await get(url)).toEqual(saved.body);
    // Saving the same again is not a change.
    await set({ ...PL, serviceVatPercent: 8.1 }).expect(200);
    await set({ vatPayer: false }).expect(200);
    expect(await get(url)).toMatchObject({ vatPayer: false, serviceVatPercent: 8.1 });
    const log = await ctx.prisma.auditLog.findMany({
      where: { action: 'location.vat_set' },
      orderBy: { id: 'asc' },
    });
    expect(log).toHaveLength(2);
    expect(log[1]).toMatchObject({
      entityId: locationId,
      actorUserId: owner.userId,
      metadata: { fields: ['vatPayer'], date: today },
    });
  });

  it('is only for owners; nobody else gets VAT, costs or net', async () => {
    await visit(ilian, 0, { sales: [{ price: 15000, cost: 6000 }] });
    const before = await summaryOf();
    for (const role of ['manager', 'staff'] as const) {
      const user = await signUp(ctx, role + '@example.com');
      await ctx.prisma.membership.create({
        data: {
          userId: user.userId,
          organizationId: orgId,
          role,
          staffAccess: role === 'staff' ? 'specialist_pro' : undefined,
          locations: { create: { locationId } },
          permissionOverrides: { viewReports: true, viewOwnEarnings: true, manageTeam: true },
        },
      });
      if (role === 'staff')
        await ctx.prisma.staffMember.update({
          where: { id: ilian },
          data: { userId: user.userId },
        });
      const own = await summaryOf(today, user.auth);
      await set(PL, user.auth).expect(403);
      for (const path of ['day-net', 'vat-settings'])
        await ctx
          .http()
          .get(`${base}/reports/${path}`)
          .query({ date: today })
          .set(user.auth)
          .expect(403);
      await set({ ...PL, serviceVatPercent: role === 'staff' ? 5 : 8 }).expect(200);
      expect(await summaryOf(today, user.auth)).toEqual(own);
    }
    expect(await summaryOf()).toEqual(before);
  });

  it('covers the earlier days with the first VAT, never with a commission base', async () => {
    await visit(ilian, 0, { date: yesterday });
    await visit(ilian, 0);
    // A slip on the first day is corrected for the earlier days too: the last one wins.
    await set({ ...PL, serviceVatPercent: 23, ...NET }).expect(200);
    await set({ ...PL, ...NET }).expect(200);
    expect(await ctx.prisma.vatSetting.count()).toBe(2);
    expect((await get('vat-settings')).firstDay).toBe(true);
    expect(await netOf(yesterday)).toMatchObject({
      vatGrosze: 800,
      commissionGrosze: 4320,
      services: { commissionBase: 'gross' },
    });
    expect(await netOf()).toMatchObject({
      vatGrosze: 800,
      commissionGrosze: 4000,
      services: { commissionBase: 'net', commissionPercent: 40 },
    });

    // Later changes start on their own day, whatever they change.
    await madeEarlier(1);
    expect((await get('vat-settings')).firstDay).toBe(false);
    expect((await set({ vatPayer: false }).expect(200)).body.firstDay).toBe(false);
    await set({ ...PL, serviceVatPercent: 5, serviceCommissionBase: 'gross' }).expect(200);
    expect(await ctx.prisma.vatSetting.count()).toBe(3);
    expect(await netOf(yesterday)).toMatchObject({ vatGrosze: 800, commissionGrosze: 4000 });
    expect(await netOf()).toMatchObject({ vatGrosze: 514, commissionGrosze: 4320 });
  });
});

describe('the purchase price is without VAT', () => {
  const reportOf = async (query: object) =>
    (await ctx.http().get(`${base}/reports`).query(query).set(owner.auth).expect(200)).body;
  const productsOf = async (auth = owner.auth) => {
    const res = await ctx.http().get(`${base}/products`).set(auth).expect(200);
    expect(registeredResponseSchema('ProductList').safeParse(res.body).error).toBeUndefined();
    return res.body as { productVatPercent?: number | null };
  };
  const join = async (role: 'manager' | 'staff', email: string, manageShop?: boolean) => {
    const user = await signUp(ctx, email);
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        staffAccess: role === 'staff' ? 'specialist_pro' : undefined,
        locations: { create: { locationId } },
        permissionOverrides: manageShop ? { manageShop } : {},
      },
    });
    return user;
  };

  it('takes VAT off the sale once, the same in the day, the report and the CSV', async () => {
    // 150.00 at 23% is 121.95 without VAT; bought for 60.00 without VAT.
    await visit(ilian, 0, { sales: [{ price: 15000, cost: 6000 }] });
    await visit(ilian, 1, { sales: [{ price: 7001, cost: 1000, quantity: 3 }] });
    await visit(ilian, 2, { sales: [{ price: 5000, cost: null }] });
    const period = { from: today, to: today };
    const products = async () => (await reportOf(period)).products;

    // Nobody said the salon pays VAT: the full price, as before.
    expect((await products()).margin).toEqual({
      quantity: 4,
      salesGrosze: 36003,
      costGrosze: 9000,
      marginGrosze: 27003,
    });
    await set({ vatPayer: false }).expect(200);
    expect((await products()).margin.marginGrosze).toBe(27003);
    const plain = await get('products-csv', period);
    expect(plain).toContain(';Cena zakupu;Marża\r\n');
    expect(plain).toContain(';150,00;60,00;90,00\r\n');

    await set(PL).expect(200);
    const sales = 36003 - vatOf(15000, 230) - vatOf(21003, 230);
    const report = await products();
    expect(report.margin).toEqual({
      quantity: 4,
      salesGrosze: sales,
      costGrosze: 9000,
      marginGrosze: sales - 9000,
      withoutVat: true,
    });
    expect(report.items[0].marginGrosze).toBe(sales - 9000);
    expect(report.suppliers[0].marginGrosze).toBe(sales - 9000);
    // What was rung up stays the full amount.
    expect(report.totalGrosze).toBe(41003);
    const csv = await get('products-csv', period);
    expect(csv).toContain(';Cena zakupu bez VAT;Marża bez VAT\r\n');
    expect(csv).toContain(';150,00;60,00;61,95\r\n');
    // The day takes the same VAT and the same purchase price, plus the specialist's share.
    const day = await netOf();
    const line = day.products.lines.find((l: { grossGrosze: number }) => l.grossGrosze === 15000);
    expect(line).toMatchObject({ vatGrosze: 2805, purchaseCostGrosze: 6000 });
    expect(line.netGrosze + line.commissionGrosze).toBe(6195);
  });

  it('counts each sale by the VAT rules of its own day', async () => {
    await visit(ilian, 0, { date: yesterday, sales: [{ price: 15000, cost: 6000 }] });
    await visit(ilian, 0, { sales: [{ price: 15000, cost: 6000 }] });
    await set({ vatPayer: false }).expect(200);
    await madeEarlier(1);
    await set(PL).expect(200);
    const { products } = await reportOf({ from: yesterday, to: today });
    expect(products.margin.marginGrosze).toBe(9000 + 6195);
  });

  it('tells the product rate only to those who see purchase prices', async () => {
    const manager = await join('manager', 'manager@example.com');
    const seller = await join('staff', 'seller@example.com', true);
    const specialist = await join('staff', 'specialist@example.com');
    expect((await productsOf()).productVatPercent).toBeNull();
    await set({ ...PL, productVatPercent: 8.5 }).expect(200);
    for (const user of [owner, manager, seller])
      expect((await productsOf(user.auth)).productVatPercent).toBe(8.5);
    expect((await productsOf(specialist.auth)).productVatPercent).toBeUndefined();
    // The settings themselves stay with the owner.
    for (const user of [manager, seller])
      await ctx.http().get(`${base}/reports/vat-settings`).set(user.auth).expect(403);
    await set({ vatPayer: false }).expect(200);
    expect((await productsOf()).productVatPercent).toBeNull();
  });
});

describe('the percent counted without VAT', () => {
  it('is the same in the day, the report, the payouts, both CSV files and the statement', async () => {
    const user = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: { locationId } },
        permissionOverrides: { viewOwnEarnings: true },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id: ilian }, data: { userId: user.userId } });
    await visit(ilian, 0, { date: yesterday, sales: [{ price: 12300 }] });
    await visit(ilian, 0, { sales: [{ price: 12300 }] });
    await set({ ...PL, ...NET }).expect(200);

    const mine = { commissionGrosze: 4000, productCommissionGrosze: 1000, payoutGrosze: 5000 };
    const then = { commissionGrosze: 4320, productCommissionGrosze: 1230, payoutGrosze: 5550 };
    expect((await summaryOf()).staff).toMatchObject([mine]);
    expect((await summaryOf(yesterday)).staff).toMatchObject([then]);
    expect((await summaryOf(today, user.auth)).staff).toMatchObject([mine]);
    const query = { from: yesterday, to: today };
    const both = { commissionGrosze: 8320, productCommissionGrosze: 2230, payoutGrosze: 10550 };
    const report = await get('', query);
    // What the percent is counted from goes beside it; nothing is said of full prices.
    const bases = (row: Record<string, unknown>, base?: string) =>
      expect([row.commissionBase, row.productCommissionBase]).toEqual([base, base]);
    bases((await summaryOf()).staff[0], 'net');
    bases((await summaryOf(yesterday)).staff[0]);
    bases((await get('', { from: today, to: today })).payouts[0], 'net');
    bases((await get('', { from: yesterday, to: yesterday })).payouts[0]);
    bases(report.payouts[0], 'mixed');
    expect(report.payouts).toMatchObject([
      { ...both, revenueGrosze: 21600, productsGrosze: 24600, commissionPercent: 40 },
    ]);
    expect(report.staff[0].commissionGrosze).toBe(8320);
    expect(report.ownerEarningsGrosze).toBe(21600 + 24600 - 10550);
    const payout = await get('payout-csv', { ...query, locale: 'en' });
    for (const amount of ['83.20', '22.30', '105.50']) expect(payout).toContain(amount);
    const visits = (await get('visits-csv', { ...query, locale: 'en' })).split('\r\n');
    expect(visits[1]).toContain('43.20');
    expect(visits[2]).toContain('40.00');
    expect(visits[2]).not.toContain('43.20');

    const month = today.slice(0, 7);
    const statement = await ctx
      .http()
      .get(`${base}/my-statement`)
      .query({ month })
      .set(user.auth)
      .expect(200);
    expect(statement.body).toMatchObject(yesterday.startsWith(month) ? both : mine);
    bases(statement.body, yesterday.startsWith(month) ? 'mixed' : 'net');
  });

  it.each([true, false])('keeps the days of a month with steps adding up: %s', async (whole) => {
    const first = today.slice(0, 7) + '-01';
    const days = [first, addDays(first, 1), addDays(first, 2)];
    const steps = [
      { fromGrosze: 0, percent: 40 },
      { fromGrosze: 27000, percent: 50 },
    ];
    await ctx
      .http()
      .patch(`${base}/reports/commissions/${ilian}`)
      .set(owner.auth)
      .send({ ratePlan: { wholeMonth: whole, steps } })
      .expect(200);
    // From the second day the percent is counted without VAT.
    for (const [fromDate, net] of [
      ['1970-01-01', false],
      [days[1]!, true],
    ] as const)
      await ctx.prisma.vatSetting.create({
        data: {
          locationId,
          fromDate: new Date(fromDate),
          vatPayer: true,
          serviceVatPermille: 80,
          productVatPermille: 230,
          serviceCommissionNet: net,
        },
      });
    // 108 zł, then 216 zł: the full prices pass 270 zł in the middle of the third visit.
    await visit(ilian, 0, { date: days[0] });
    await visit(ilian, 0, { date: days[1] });
    await visit(ilian, 1, { date: days[1] });
    await visit(ilian, 0, { date: days[2] });
    const pays: number[] = [];
    for (const day of days) {
      const net = await netOf(day);
      pays.push(net.commissionGrosze + net.monthTopUpGrosze);
      const { staff } = await summaryOf(day);
      expect(staff[0].commissionGrosze).toBe(pays.at(-1));
      if (day === days[1])
        expect(net.services).toMatchObject(
          whole
            ? { commissionGrosze: 10000, monthTopUpGrosze: 1080, commissionPercent: 50 }
            : { commissionGrosze: 8500, monthTopUpGrosze: 0, commissionPercent: null },
        );
    }
    expect(pays).toEqual(whole ? [4320, 11080, 5000] : [4320, 8500, 5000]);
    const report = await get('', { from: days[0], to: days[2] });
    expect(report.payouts[0].commissionGrosze).toBe(sum(pays));
    const later = await get('', { from: days[1], to: days[2] });
    expect(later.payouts[0].commissionGrosze).toBe(pays[1]! + pays[2]!);
    const csv = await get('visits-csv', { from: days[0], to: days[2], locale: 'en' });
    expect(csv).toContain(whole ? '70.80' : '45.00');
  });
});
