import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const holdDays = 3;
let ctx: TestContext;
let owner: SignedInUser;
let specialist: SignedInUser;
let base: string;
let visit: string;
let clientProducts: string;
let visitId: string;
let staffId: string;
let membershipId: string;
let orgId: string;
let slug: string;
let day: string;
let pastStart: Date;
let oil: string;
let wax: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

async function product(name: string, priceGrosze: number, stockQuantity: number) {
  const res = await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({ name, priceGrosze, stockQuantity, inSalonShop: true })
    .expect(201);
  return res.body.id as string;
}

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'fo-owner@example.com');
  specialist = await signUp(ctx, 'fo-staff@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'FO');
  ({ orgId, slug } = org);
  base = `/v1/organizations/${orgId}/locations/${org.locationId}`;
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: 1, onlineBookingEnabled: true, shopReservationDays: holdDays, ...LEGAL_TEXTS })
    .expect(200);
  const service = await ctx
    .http()
    .post(base + '/services')
    .set(owner.auth)
    .send({ name: 'Strzyżenie brody', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  const staff = await ctx
    .http()
    .post(base + '/staff')
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  staffId = staff.body.id;
  const membership = await ctx.prisma.membership.create({
    data: {
      userId: specialist.userId,
      organizationId: orgId,
      role: 'staff',
      staffAccess: 'specialist',
      locations: { create: [{ locationId: org.locationId }] },
    },
  });
  membershipId = membership.id;
  await ctx.prisma.staffMember.update({
    where: { id: staffId },
    data: { userId: specialist.userId },
  });
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '17:00' }],
      })),
    })
    .expect(200);
  oil = await product('Olejek', 2500, 1);
  wax = await product('Wosk', 1800, 3);

  const today = localToday(Date.now(), tz);
  const start = new Date(zonedToInstant(addDays(today, 3), 600, tz)).toISOString();
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId: service.body.id, staffId, start })
    .expect(201);
  const link = `/v1/public/holds/${hold.body.holdId}`;
  const email = 'fo-client@example.com';
  await ctx
    .http()
    .post(link + '/code')
    .send({
      holdToken: hold.body.holdToken,
      name: 'Anna Nowak',
      phone: '+48600200301',
      locale: 'pl',
      email,
      acceptTerms: true,
    })
    .expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  expect(code).toBeDefined();
  const booked = await ctx
    .http()
    .post(link + '/confirm')
    .send({ holdToken: hold.body.holdToken, code })
    .expect(200);
  visitId = booked.body.appointment.id;
  visit = `${base}/appointments/${visitId}`;
  clientProducts = `/v1/public/appointments/${booked.body.manageToken}/products`;
  day = addDays(today, -1);
  pastStart = new Date(zonedToInstant(day, 600, tz));
});

async function reserve(productId: string, quantity: number) {
  const res = await ctx.http().post(clientProducts).send({ productId, quantity }).expect(200);
  const rows = res.body.reservations as { id: string; productId: string; quantity: number }[];
  const row = rows.filter((r) => r.productId === productId).at(-1)!;
  expect(row).toMatchObject({ productId, quantity, status: 'reserved' });
  return row.id;
}

async function finish(status: 'completed' | 'no_show') {
  // Advance the visit only. The real status and payment endpoints still apply all their checks.
  const end = new Date(pastStart.getTime() + 30 * 60_000);
  const booked = await ctx.prisma.appointment.update({
    where: { id: visitId },
    data: { startAt: pastStart, endAt: end, blockedUntil: end },
  });
  const marked = await ctx
    .http()
    .post(visit + '/status')
    .set(specialist.auth)
    .send({ version: booked.version, status })
    .expect(200);
  if (status === 'completed') {
    await ctx
      .http()
      .post(visit + '/payment')
      .set(owner.auth)
      .send({ version: marked.body.version, paid: true, method: 'cash' })
      .expect(200);
  }
}

const hand = (id: string) =>
  ctx.http().post(`${visit}/reservations/${id}/hand-over`).set(specialist.auth);
const card = () =>
  ctx
    .http()
    .get(visit + '/reservations')
    .set(specialist.auth)
    .expect(200);
const client = () => ctx.http().get(clientProducts).expect(200);
const orders = (status: 'open' | 'done') =>
  ctx
    .http()
    .get(base + '/shop/reservations')
    .set(owner.auth)
    .query({ status })
    .expect(200);
const expire = (offsetMs: number) =>
  ctx.app
    .get(ReservationsService)
    .expireOverdue(new Date(zonedToInstant(addDays(day, holdDays), 600, tz) + offsetMs));

async function inventory(productId: string, physical: number, held: number) {
  const stock = await ctx
    .http()
    .get(base + '/products')
    .set(owner.auth)
    .expect(200);
  expect(stock.body.products).toContainEqual(
    expect.objectContaining({ id: productId, stockQuantity: physical }),
  );
  const reserved = stock.body.reserved.filter(
    (r: { productId: string }) => r.productId === productId,
  );
  expect(reserved).toEqual(held ? [{ productId, quantity: held }] : []);
  const shop = await ctx.http().get(`/v1/public/locations/${slug}/products`).expect(200);
  expect(shop.body.products).toContainEqual(
    expect.objectContaining({ id: productId, available: physical > held }),
  );
}

async function accounting(pieces: number, productsGrosze: number, expectedCashGrosze: number) {
  const sales = await ctx
    .http()
    .get(visit + '/products')
    .set(specialist.auth)
    .expect(200);
  expect(sales.body.totalGrosze).toBe(productsGrosze);
  const till = await ctx
    .http()
    .get(base + '/reports/till-close')
    .set(owner.auth)
    .query({ date: localToday(Date.now(), tz) })
    .expect(200);
  expect(till.body).toMatchObject({ visitsProductsGrosze: productsGrosze, expectedCashGrosze });
  const report = await ctx
    .http()
    .get(base + '/reports')
    .set(owner.auth)
    .query({ from: day, to: day })
    .expect(200);
  expect(report.body.products).toMatchObject({ quantity: pieces, totalGrosze: productsGrosze });
  if (pieces)
    expect(report.body.products.staff).toEqual([
      expect.objectContaining({ id: staffId, quantity: pieces, totalGrosze: productsGrosze }),
    ]);
  return sales.body.sales;
}

it('hands both products to the client at their reserved prices and closes the paid till', async () => {
  const one = await reserve(oil, 1);
  const three = await reserve(wax, 3);
  expect((await card()).body.toHandGrosze).toBe(7900);
  await ctx
    .http()
    .patch(`${base}/products/${wax}`)
    .set(owner.auth)
    .send({ priceGrosze: 3200 })
    .expect(200);
  await finish('completed');
  await hand(one).expect(200);
  await hand(three).expect(200);
  expectError((await hand(three).expect(409)).body, 'NOT_RESERVED');
  const collected = [
    expect.objectContaining({ id: one, quantity: 1, unitPriceGrosze: 2500, status: 'handed' }),
    expect.objectContaining({ id: three, quantity: 3, unitPriceGrosze: 1800, status: 'handed' }),
  ];
  expect((await client()).body.reservations).toEqual(collected);
  expect((await card()).body).toMatchObject({ reservations: collected, toHandGrosze: 0 });
  await inventory(oil, 0, 0);
  await inventory(wax, 0, 0);
  const sales = await accounting(4, 7900, 15900);
  expect(sales).toContainEqual(
    expect.objectContaining({ productId: wax, quantity: 3, unitPriceGrosze: 1800 }),
  );
  const closed = await ctx
    .http()
    .put(base + '/reports/till-close')
    .set(owner.auth)
    .send({ date: localToday(Date.now(), tz), countedCashGrosze: 15900 })
    .expect(200);
  expect(closed.body.close).toMatchObject({ expectedCashGrosze: 15900, differenceGrosze: 0 });
});

it('keeps the hold after a client reschedules and releases it once at the new deadline', async () => {
  await reserve(oil, 1);
  const date = addDays(localToday(Date.now(), tz), 3);
  await ctx
    .http()
    .post(clientProducts.replace('/products', '/reschedule'))
    .send({ start: new Date(zonedToInstant(date, 720, tz)).toISOString() })
    .expect(200);
  const service = ctx.app.get(ReservationsService);
  const due = addDays(date, holdDays);
  expect(await service.expireOverdue(new Date(zonedToInstant(due, 600, tz)))).toBe(0);
  await inventory(oil, 1, 1);
  const deadline = new Date(zonedToInstant(due, 720, tz));
  expect(await service.expireOverdue(deadline)).toBe(1);
  expect(await service.expireOverdue(deadline)).toBe(0);
  await inventory(oil, 1, 0);
});

it('refuses handover of a visit from another salon even for the same owner', async () => {
  const id = await reserve(oil, 1);
  await finish('completed');
  const other = await createOrgWithLocation(ctx, owner, 'Second');
  const foreign = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
  await ctx
    .http()
    .post(`${foreign}/appointments/${visitId}/reservations/${id}/hand-over`)
    .set(owner.auth)
    .expect(404);
  expect((await card()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'reserved' }),
  ]);
  await inventory(oil, 1, 1);
  expect(await ctx.prisma.productSale.count()).toBe(0);
});

it('keeps uncollected pieces until the exact salon deadline, then frees them without revenue', async () => {
  const id = await reserve(wax, 3);
  await finish('completed');
  expect(await expire(-1)).toBe(0);
  expect((await client()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'reserved' }),
  ]);
  expect((await orders('open')).body.orders).toEqual([
    expect.objectContaining({ id, quantity: 3 }),
  ]);
  await inventory(wax, 3, 3);
  await accounting(0, 0, 8000);
  expect(await expire(0)).toBe(1);
  expect(await expire(1)).toBe(0);
  const expired = [expect.objectContaining({ id, status: 'expired', quantity: 3 })];
  expect((await card()).body).toMatchObject({ reservations: expired, toHandGrosze: 0 });
  expect((await client()).body).toMatchObject({ reservations: expired, totalGrosze: 0 });
  expect((await orders('done')).body.orders).toEqual(expired);
  await inventory(wax, 3, 0);
  await accounting(0, 0, 8000);
});

it.each([
  ['2024-03-28', '2024-03-31'],
  ['2024-10-24', '2024-10-27'],
])(
  'keeps the local visit and later pickup deadlines across the clock change on %s → %s',
  async (start, due) => {
    day = start;
    pastStart = new Date(zonedToInstant(day, 600, tz));
    await reserve(oil, 1);
    await ctx
      .http()
      .put(`${visit}/used-products/${wax}`)
      .set(owner.auth)
      .send({ used: true })
      .expect(200);
    await finish('completed');
    await ctx
      .http()
      .post(clientProducts + '/pickup')
      .send({ productId: wax })
      .expect(200);
    // The client ordered at 12:00:25.123, two hours after the visit started.
    await ctx.prisma.productReservation.updateMany({
      where: { appointmentId: visitId, afterVisitPickup: true },
      data: { createdAt: new Date(zonedToInstant(day, 720, tz) + 25_123) },
    });
    const service = ctx.app.get(ReservationsService);
    for (const deadline of [zonedToInstant(due, 600, tz), zonedToInstant(due, 720, tz) + 25_123]) {
      expect(await service.expireOverdue(new Date(deadline - 1))).toBe(0);
      expect(await service.expireOverdue(new Date(deadline))).toBe(1);
      expect(await service.expireOverdue(new Date(deadline))).toBe(0);
    }
    await inventory(oil, 1, 0);
    await inventory(wax, 3, 0);
  },
);

it('takes one of three individually reserved pieces, then expires only the other two', async () => {
  const first = await reserve(wax, 1);
  await reserve(wax, 1);
  await reserve(wax, 1);
  await finish('completed');
  await hand(first).expect(200);
  expect((await card()).body.toHandGrosze).toBe(3600);
  await inventory(wax, 2, 2);
  await accounting(1, 1800, 9800);
  expect(await expire(0)).toBe(2);
  expect(
    (await client()).body.reservations.map((r: { status: string }) => r.status).sort(),
  ).toEqual(['expired', 'expired', 'handed']);
  await inventory(wax, 2, 0);
  await accounting(1, 1800, 9800);
});

it('releases availability on a no-show, refuses hand-over and never charges the till', async () => {
  const id = await reserve(oil, 1);
  await inventory(oil, 1, 1);
  await finish('no_show');
  expect((await orders('open')).body.openCount).toBe(0);
  await inventory(oil, 1, 0);
  expect((await card()).body.toHandGrosze).toBe(0);
  expectError((await hand(id).expect(409)).body, 'NOT_RESERVED');
  await accounting(0, 0, 0);
  expect(await expire(0)).toBe(0);
  expect((await client()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'expired' }),
  ]);
  expect((await orders('done')).body.orders).toEqual([
    expect.objectContaining({ id, visitStatus: 'no_show', status: 'expired' }),
  ]);
});

it('rolls back a hand-over if stock disappeared and sells once after stock is restored', async () => {
  const id = await reserve(oil, 1);
  const setStock = (stockQuantity: number) =>
    ctx.http().patch(`${base}/products/${oil}`).set(owner.auth).send({ stockQuantity }).expect(200);
  await setStock(0);
  await finish('completed');
  expectError((await hand(id).expect(409)).body, 'OUT_OF_STOCK');
  expect((await client()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'reserved' }),
  ]);
  await inventory(oil, 0, 1);
  await accounting(0, 0, 8000);
  await setStock(1);
  await hand(id).expect(200);
  await inventory(oil, 0, 0);
  await accounting(1, 2500, 10500);
});

it('keeps the specialist’s own pickup visible but refuses a sale with read-only visit access', async () => {
  const id = await reserve(oil, 1);
  await finish('completed');
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/members/${membershipId}/permissions`)
    .set(owner.auth)
    .send({ version: 1, staffCategoryId: null, overrides: { changeOwnAppointments: false } })
    .expect(200);
  expect((await card()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'reserved' }),
  ]);
  expectError((await hand(id).expect(403)).body, 'FORBIDDEN');
  await inventory(oil, 1, 1);
  await accounting(0, 0, 8000);
});

it('never charges three pieces for a partial request on a single reservation', async () => {
  const id = await reserve(wax, 3);
  await finish('completed');
  expectError((await hand(id).send({ quantity: 1 }).expect(400)).body, 'VALIDATION_ERROR');
  expect((await client()).body.reservations).toEqual([
    expect.objectContaining({ id, quantity: 3, status: 'reserved' }),
  ]);
  await inventory(wax, 3, 3);
  await accounting(0, 0, 8000);
});

it('settles an older no-show that still has a waiting reservation on the next expiry run', async () => {
  const id = await reserve(oil, 1);
  // Persist the state left by earlier versions, still inside the salon's three-day window.
  await ctx.prisma.appointment.update({
    where: { id: visitId },
    data: {
      status: 'no_show',
      startAt: pastStart,
      endAt: new Date(pastStart.getTime() + 1800000),
      blockedUntil: new Date(pastStart.getTime() + 1800000),
    },
  });
  expect(await ctx.app.get(ReservationsService).expireOverdue()).toBe(1);
  expect((await client()).body.reservations).toEqual([
    expect.objectContaining({ id, status: 'expired' }),
  ]);
  await inventory(oil, 1, 0);
  await accounting(0, 0, 0);
});

it('notifies the salon once when the client orders a product after the visit', async () => {
  await ctx
    .http()
    .put(visit + '/used-products/' + wax)
    .set(owner.auth)
    .send({ used: true })
    .expect(200);
  await finish('completed');
  const { locationId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visitId } });
  const branch = await ctx
    .http()
    .post('/v1/organizations/' + orgId + '/locations')
    .set(owner.auth)
    .send({ ...LOCATION, name: 'Other branch' })
    .expect(201);
  const manager = await signUp(ctx, 'pickup-manager@example.org');
  const other = await signUp(ctx, 'pickup-staff@example.org');
  const reception = await signUp(ctx, 'pickup-desk@example.org');
  const branchManager = await signUp(ctx, 'pickup-branch@example.org');
  const removed = await signUp(ctx, 'pickup-removed@example.org');
  const outsider = await signUp(ctx, 'pickup-elsewhere@example.org');
  await createOrgWithLocation(ctx, outsider, 'Other studio');
  for (const user of [manager, other, reception, branchManager, removed]) {
    const member = await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: user.userId,
        role: user === other || user === reception ? 'staff' : 'manager',
        staffAccess: user === reception ? 'reception' : 'specialist',
        locations: { create: { locationId: user === branchManager ? branch.body.id : locationId } },
      },
    });
    if (user === removed) await ctx.prisma.membership.delete({ where: { id: member.id } });
  }
  const pickup = () =>
    ctx
      .http()
      .post(clientProducts + '/pickup')
      .send({ productId: wax })
      .expect(200);
  await Promise.all([pickup(), pickup()]);
  const rows = await ctx.prisma.notification.findMany({
    where: { appointmentId: visitId, type: 'appointment.product_added' },
  });
  expect(rows.map((r) => r.userId).sort()).toEqual(
    [owner.userId, manager.userId, specialist.userId].sort(),
  );
  expect(rows[0]!.data).toMatchObject({ products: [expect.stringContaining('Wosk ×1')] });
  const service = ctx.app.get(ReservationsService);
  const lastDay = new Date(Date.now() + 2.5 * 86_400_000);
  await Promise.all([service.expireOverdue(lastDay), service.expireOverdue(lastDay)]);
  expect(await ctx.prisma.notificationOutbox.count({ where: { type: 'visit_pickup_order' } })).toBe(
    1,
  );
});
