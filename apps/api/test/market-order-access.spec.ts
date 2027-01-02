import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MembershipRole, StaffAccess } from '../src/generated/prisma/client';
import type { ClientOrderResponse } from '../src/shop/market-basket.schemas';
import { ShippingMail } from '../src/shop/shipping-mail';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { instantToLocal } from '../src/scheduling/time';
import { deliverPush } from './audit-notif-helpers';
import { createTestApp, resetState, signUp, type SignedInUser, type TestContext } from './helpers';
import {
  clientLogin,
  createOffer,
  openSalon,
  pickupSlots,
  type Auth,
  type Offer,
  type Salon,
} from './market-fixture';
import { verifiedSeller } from './seller-fixture';

/**
 * Task A23: whoever works with one part of a Market order learns nothing about the others. North
 * and Branch are two locations of one company, South is another company.
 */
const ANNA = 'anna.parts@example.com';
const BASKET = '/v1/client/market/basket';
const ORDERS = '/v1/client/market/orders';

let ctx: TestContext;
let anna: Auth;
let north: Salon;
let branch: Salon;
let south: Salon;
let offers: { comb: Offer; brush: Offer; razor: Offer };
/** Work at Branch only. */
let manager: SignedInUser;
let shopkeeper: SignedInUser;

async function member(email: string, role: MembershipRole, staffAccess?: StaffAccess) {
  const user = await signUp(ctx, email);
  await ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: branch.orgId,
      role,
      staffAccess,
      permissionOverrides: staffAccess === 'specialist_pro' ? { manageShop: true } : {},
      locations: { create: { locationId: branch.locationId } },
    },
  });
  return user;
}

/** A Market order of `[offer, quantity]` lines, picked up at each salon at its last free time. */
async function order(lines: [Offer, number][], salons: Salon[]): Promise<ClientOrderResponse> {
  const basket = async () => (await ctx.http().get(BASKET).set(anna).expect(200)).body;
  const put = async (path: string, body: object) => {
    const { revision } = await basket();
    await ctx
      .http()
      .put(BASKET + path)
      .set(anna)
      .send({ ...body, revision })
      .expect(200);
  };
  for (const [offer, quantity] of lines) await put(`/items/${offer.marketOfferId}`, { quantity });
  for (const salon of salons)
    await put(`/pickups/${salon.slug}`, { pickupAt: (await pickupSlots(ctx, salon)).at(-1) });
  const { version } = (await basket()).calculation;
  await ctx.http().post(`${BASKET}/confirm`).set(anna).send({ version }).expect(200);
  const { body } = await ctx
    .http()
    .post(ORDERS)
    .set(anna)
    .set('Idempotency-Key', randomUUID())
    .send({ version })
    .expect(201);
  return body.order;
}
const threeParts = () =>
  order(
    [
      [offers.comb, 2],
      [offers.brush, 1],
      [offers.razor, 1],
    ],
    [north, branch, south],
  );

const at = (salon: Salon) => `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
const get = (user: SignedInUser, path: string) => ctx.http().get(path).set(user.auth);
const listed = async (user: SignedInUser, salon: Salon) =>
  (await get(user, `${at(salon)}/shop/orders`).expect(200)).body.orders;
const change = (user: SignedInUser, salon: Salon, id: string, status: string) =>
  ctx
    .http()
    .post(`${at(salon)}/shop/orders/${id}/status`)
    .set(user.auth)
    .send(status === 'delivered' ? { status, pickupPaymentMethod: 'cash' } : { status });
const partAt = (whole: ClientOrderResponse, salon: Salon) =>
  whole.parts.find((p) => p.salonSlug === salon.slug)!;

/** Every location page that shows orders or what comes of them: money, stock and times. */
function pages() {
  const now = Date.now();
  const date = (days: number) => instantToLocal(now + days * 86_400_000, 'Europe/Warsaw').date;
  const period = `from=${date(-1)}&to=${date(1)}`;
  return [
    '/shop/orders',
    '/shop/reservations?status=open',
    '/shop/reservations?status=done',
    `/calendar?from=${date(0)}&to=${date(20)}`,
    `/reports?${period}`,
    `/reports/day-summary?date=${date(0)}`,
    `/reports/visits-csv?${period}`,
    `/reports/payout-csv?${period}`,
    `/reports/products-csv?${period}`,
    `/reports/stock-history-csv?${period}`,
    `/reports/till-csv?${period}`,
    `/reports/till-close?date=${date(0)}`,
    '/products',
    '/products/export.csv',
  ];
}

const PRODUCTS = { comb: 'Comb', brush: 'Brush', razor: 'Razor' };
/** The whole order, and every part but the one at `own`. */
function expectNothingElse(text: string, whole: ClientOrderResponse, own: Salon) {
  expect(text).not.toContain(whole.id);
  // 7000 + 2300 + 4100, as JSON and as in the CSV files.
  expect(text).not.toMatch(/:13400\b|\b134[,.]00\b/);
  for (const [salon, name, words, total] of [
    [north, PRODUCTS.comb, 'North Centrum', /:7000\b|\b70[,.]00\b/],
    [branch, PRODUCTS.brush, 'Branch Centrum', /:2300\b|\b23[,.]00\b/],
    [south, PRODUCTS.razor, 'South', /:4100\b|\b41[,.]00\b/],
  ] as const) {
    if (salon === own) continue;
    expect(text).not.toContain(partAt(whole, salon).id);
    expect(text).not.toContain(name);
    expect(text).not.toContain(words);
    expect(text).not.toMatch(total);
  }
}

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  north = await openSalon(ctx, await signUp(ctx, 'north@example.com'), 'North');
  south = await openSalon(ctx, await signUp(ctx, 'south@example.com'), 'South');
  // Opened like any salon, then moved into North's company, with a seller of that company.
  branch = await openSalon(ctx, north.owner, 'Branch');
  await ctx.prisma.seller.delete({ where: { id: branch.sellerId } });
  branch.orgId = north.orgId;
  await ctx.prisma.location.update({
    where: { id: branch.locationId },
    data: { organizationId: branch.orgId, email: 'branch@example.com' },
  });
  branch.sellerId = (await verifiedSeller(ctx, branch.locationId, north.owner.userId)).id;
  offers = {
    comb: await createOffer(ctx, north, PRODUCTS.comb, 3500, { lowStockAt: 4 }),
    brush: await createOffer(ctx, branch, PRODUCTS.brush, 2300, { lowStockAt: 4 }),
    razor: await createOffer(ctx, south, PRODUCTS.razor, 4100, { lowStockAt: 4 }),
  };
  manager = await member('manager@example.com', 'manager');
  shopkeeper = await member('shopkeeper@example.com', 'staff', 'specialist_pro');
  anna = await clientLogin(ctx, ANNA);
});

describe('orders, sales and reports of one location', () => {
  it('hold only its own part, before and after the hand-over', { timeout: 60_000 }, async () => {
    const whole = await threeParts();
    const viewers = [
      [north.owner, north],
      [north.owner, branch],
      [manager, branch],
      [shopkeeper, branch],
      [south.owner, south],
    ] as const;
    const check = async () => {
      for (const [user, salon] of viewers) {
        const orders = await listed(user, salon);
        expect(orders.map((o: { id: string }) => o.id)).toEqual([partAt(whole, salon).id]);
        for (const page of pages()) {
          const res = await get(user, at(salon) + page);
          // A specialist who only runs the shop has no reports.
          if (user !== shopkeeper) expect([page, res.status]).toEqual([page, 200]);
          expectNothingElse(res.text, whole, salon);
        }
      }
    };
    await check();
    for (const [user, salon] of [
      [north.owner, north],
      [shopkeeper, branch],
      [south.owner, south],
    ] as const)
      for (const status of ['accepted', 'delivered']) {
        const { text } = await change(user, salon, partAt(whole, salon).id, status).expect(200);
        expectNothingElse(text, whole, salon);
      }
    expect(await ctx.prisma.productSale.count()).toBe(3);
    await check();
    // The checks above looked at real sales.
    const csv = await get(manager, at(branch) + pages().find((p) => p.includes('/products-csv'))!);
    expect(csv.text).toContain(PRODUCTS.brush);
    expect(csv.text).toMatch(/\b23,00\b/);
    const till = await get(
      south.owner,
      at(south) + pages().find((p) => p.includes('/till-close'))!,
    );
    expect(till.text).toMatch(/:4100\b/);
  });

  it('are closed to people of another location and of another company', async () => {
    const whole = await threeParts();
    for (const [user, foreign] of [
      [manager, [north, south]],
      [shopkeeper, [north, south]],
      [south.owner, [north, branch]],
      [north.owner, [south]],
    ] as const)
      for (const salon of foreign) {
        for (const page of pages()) {
          const res = await get(user, at(salon) + page);
          expect([page, res.status]).toEqual([page, 404]);
        }
        for (const status of ['accepted', 'delivered', 'cancelled'])
          await change(user, salon, partAt(whole, salon).id, status).expect(404);
      }
    // Neither can a foreign part, or the whole order, be reached through the own location.
    for (const user of [north.owner, manager, shopkeeper])
      for (const id of [partAt(whole, north).id, partAt(whole, south).id, whole.id]) {
        const { body } = await change(user, branch, id, 'delivered').expect(404);
        expect(body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Order not found' });
      }
    const rows = await ctx.prisma.shopOrder.findMany();
    expect(rows.map((o) => o.status)).toEqual(['new', 'new', 'new']);
  });

  it('stop being accessible as soon as the specialist leaves the team', async () => {
    const path = at(branch) + '/shop/orders';
    await get(shopkeeper, path).expect(200);
    await ctx.prisma.membership.deleteMany({
      where: { userId: shopkeeper.userId, organizationId: branch.orgId },
    });
    await get(shopkeeper, path).expect(404);
  });

  it('need the right to run the shop, and show contacts only with that right', async () => {
    const whole = await threeParts();
    const reception = await member('reception@example.com', 'staff', 'reception');
    const specialist = await member('specialist@example.com', 'staff', 'specialist');
    const { id } = partAt(whole, branch);
    for (const user of [reception, specialist]) {
      await get(user, `${at(branch)}/shop/orders`).expect(403);
      await change(user, branch, id, 'accepted').expect(403);
      await change(user, branch, id, 'delivered').expect(403);
    }
    expect(await listed(manager, branch)).toMatchObject([{ id, email: ANNA }]);
    expect(await listed(shopkeeper, branch)).toMatchObject([{ id, email: null, phone: null }]);
    const { body } = await change(shopkeeper, branch, id, 'accepted').expect(200);
    expect(body).toMatchObject({ status: 'accepted', email: null });
    await ctx.prisma.membership.deleteMany({
      where: { userId: shopkeeper.userId, organizationId: branch.orgId },
    });
    await change(shopkeeper, branch, id, 'delivered').expect(404);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(
      (await change(manager, branch, id, 'delivered').expect(200)).body.pickupPaymentMethod,
    ).toBe('cash');
  });
});

describe('the buyer', () => {
  /** A card in the company of `salon`, with a visit at `visited`. */
  async function card(salon: Salon, name: string, visited?: Salon) {
    const { id: customerId } = await ctx.prisma.customer.create({
      data: { organizationId: salon.orgId, name, email: ANNA, phone: '+48600700800' },
    });
    if (!visited) return;
    const { locationId, staffId } = visited;
    const { id: serviceId } = await ctx.prisma.service.findFirstOrThrow({ where: { locationId } });
    const end = new Date('2026-01-05T10:30:00Z');
    await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId,
        serviceId,
        customerId,
        status: 'completed',
        source: 'manual',
        startAt: new Date('2026-01-05T10:00:00Z'),
        endAt: end,
        blockedUntil: end,
        durationMinutes: 30,
        bufferMinutes: 0,
        priceGrosze: 9000,
      },
    });
  }
  const names = async (salon: Salon) =>
    (await ctx.prisma.shopOrder.findMany({ where: { locationId: salon.locationId } })).map(
      (o) => o.name,
    );

  it('is named only where the staff know them: not from the card of another location', async () => {
    await card(north, 'Anna of North', north);
    // South has one location, so every client of the company is its client.
    await card(south, 'Anna of South');
    const whole = await threeParts();
    const { id } = partAt(whole, branch);
    expect(await names(north)).toEqual(['Anna of North']);
    expect(await names(south)).toEqual(['Anna of South']);
    expect(await names(branch)).toEqual(['#' + id.slice(0, 8).toUpperCase()]);
    // The client list has the same rule: the order opens nobody's card.
    const clients = `/v1/organizations/${branch.orgId}/customers`;
    for (const search of ['Anna', ANNA])
      expect((await get(manager, `${clients}?search=${search}`).expect(200)).body).toEqual([]);
    await get(manager, `${clients}/export.csv`).expect(403);
  });

  it('is named at a location they have visited', async () => {
    await card(branch, 'Anna', branch);
    await order([[offers.brush, 1]], [branch]);
    expect(await names(branch)).toEqual(['Anna']);
  });
});

it('e-mails, alerts and pushes tell each location about its own part only', async () => {
  const people = [north.owner, manager, shopkeeper, south.owner];
  for (const [i, user] of people.entries())
    await ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(user.auth)
      .send({
        endpoint: `https://fcm.googleapis.com/fcm/send/${i}`,
        keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
      })
      .expect(204);
  ctx.mail.clear();
  const whole = await threeParts();
  await ctx.app.get(ShippingMail).flush();
  const inbox = {
    [north.owner.email]: north,
    'branch@example.com': branch,
    [south.owner.email]: south,
  };
  expect(ctx.mail.sent.map((m) => m.to).sort()).toEqual([...Object.keys(inbox), ANNA].sort());
  for (const [email, salon] of Object.entries(inbox)) {
    const mail = JSON.stringify(ctx.mail.lastTo(email));
    expect(mail).toContain(partAt(whole, salon).id);
    expect(mail).not.toContain(ANNA);
    expectNothingElse(mail, whole, salon);
  }

  // The later letters name one part each.
  ctx.mail.clear();
  for (const salon of [north, branch, south])
    for (const status of ['accepted', 'delivered'])
      await change(salon.owner, salon, partAt(whole, salon).id, status).expect(200);
  await ctx.app.get(ShippingMail).flush();
  expect(ctx.mail.sent.map((m) => m.to)).toEqual([ANNA, ANNA, ANNA]);
  for (const { text } of ctx.mail.sent) expect(text.match(/Centrum/g)).toHaveLength(1);

  // Each sale left the stock at its alert level.
  await ctx.app.get(StaffAlertsJobs).run();
  await deliverPush(ctx);
  const told = async (user: SignedInUser) => {
    const feed = await get(user, '/v1/me/notifications').expect(200);
    const push = ctx.push.sent.filter((p) => p.endpoint.endsWith('/' + people.indexOf(user)));
    expect(push).toHaveLength(feed.body.length);
    return JSON.stringify([feed.body, push]);
  };
  expect(await told(manager)).toContain(PRODUCTS.brush);
  expectNothingElse(await told(manager), whole, branch);
  expect(await told(south.owner)).toContain(PRODUCTS.razor);
  expectNothingElse(await told(south.owner), whole, south);
  // Whoever runs the shop is told about its order; the stock alert is for the managers.
  expect(await told(shopkeeper)).toContain(partAt(whole, branch).id);
  expect(await told(shopkeeper)).not.toContain(PRODUCTS.brush);
  expectNothingElse(await told(shopkeeper), whole, branch);
  const both = await told(north.owner);
  expect(both).toContain(PRODUCTS.comb);
  expect(both).toContain(PRODUCTS.brush);
  expect(both).not.toContain(whole.id);
  expect(both).not.toContain(PRODUCTS.razor);
});

it('two sellers in one salon have separate parts there, and a part names no other', async () => {
  const guest = await createOffer(ctx, branch, 'Scissors', 5200);
  const seller = await verifiedSeller(ctx, branch.locationId, branch.owner.userId);
  await ctx.prisma.sellerOffer.update({
    where: { legacyProductId: guest.id },
    data: { sellerId: seller.id },
  });
  const whole = await order(
    [
      [offers.brush, 1],
      [guest, 1],
    ],
    [branch],
  );
  const rows = await listed(manager, branch);
  expect(rows).toHaveLength(2);
  const lines = (o: { items: { name: string }[] }) => o.items.map((i) => i.name);
  expect(rows.map(lines).sort()).toEqual([[PRODUCTS.brush], ['Scissors']]);
  const [first, second] = rows;
  await change(manager, branch, first.id, 'accepted').expect(200);
  const { text, body } = await change(manager, branch, first.id, 'delivered').expect(200);
  expect(body.totalGrosze).toBe(first.totalGrosze);
  for (const secret of [whole.id, second.id, ...lines(second), ':7500'])
    expect(text).not.toContain(secret);
  // The other seller's part is still waiting, with its own piece held.
  const now = await listed(manager, branch);
  expect(now.find((o: { id: string }) => o.id === second.id)).toEqual(second);
  expect(JSON.stringify(now)).not.toContain(whole.id);
  expect(await ctx.prisma.productSale.count()).toBe(1);
  expect(await ctx.prisma.$queryRaw`SELECT quantity FROM stock_hold`).toEqual([{ quantity: 1 }]);
});

it('an old order that mixes sellers stays visible and can be handed over', async () => {
  const { id } = (await order([[offers.brush, 1]], [branch])).parts[0]!;
  await ctx.prisma.shopOrder.update({
    where: { id },
    data: { sellerId: null, clientOrderId: null },
  });
  expect(await listed(manager, branch)).toMatchObject([{ id, status: 'new', totalGrosze: 2300 }]);
  await change(shopkeeper, branch, id, 'accepted').expect(200);
  const { body } = await change(shopkeeper, branch, id, 'delivered').expect(200);
  expect(body).toMatchObject({ id, status: 'delivered' });
});
