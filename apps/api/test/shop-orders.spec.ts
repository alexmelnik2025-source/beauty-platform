import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { publishMarket, suspendMarket } from './country-fixture';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Fix 3 (28.11.2026): "Mój sklep" → "Zamówienia" — every product put aside for a visit at the
 * location in one list, with the rules of "Do wydania klientowi" in the visit card.
 */

const TZ = 'Europe/Warsaw';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.orders@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
let day: string;

interface Order {
  id: string;
  appointmentId: string;
  name: string;
  status: string;
  clientName: string | null;
  clientPhone: string | null;
  staffName: string;
  canHandOver: boolean;
  canCancel: boolean;
  [key: string]: unknown;
}

beforeAll(async () => {
  ctx = await createTestApp();
  // Concurrent handovers share a listening server.
  await ctx.app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const ids: string[] = [];
  for (const displayName of ['Kasia', 'Ola']) {
    const id = (
      await ctx
        .http()
        .post(`${base}/staff`)
        .set(owner.auth)
        .send({ displayName, serviceIds: [serviceId] })
        .expect(201)
    ).body.id as string;
    await ctx
      .http()
      .put(`${base}/staff/${id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    ids.push(id);
  }
  [kasiaId, olaId] = ids as [string, string];
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

const orders = (status: 'open' | 'done', auth = owner.auth) =>
  ctx.http().get(`${base}/shop/reservations?status=${status}`).set(auth).expect(200);

function lastCode(): string {
  const match = ctx.mail.lastTo(CLIENT.email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

/** Books online with `staffId`; returns the visit id and its "manage" token. */
async function book(hh: number, staffId: string) {
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh) })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({ holdToken: h.body.holdToken, ...CLIENT })
    .expect(202);
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code: lastCode() })
    .expect(200);
  return { id: c.body.appointment.id as string, token: c.body.manageToken as string };
}

const product = async (name: string, priceGrosze: number) =>
  (
    await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name, priceGrosze, stockQuantity: 5, inSalonShop: true })
      .expect(201)
  ).body as { id: string };

const putAside = (token: string, productId: string, quantity = 1) =>
  ctx
    .http()
    .post(`/v1/public/appointments/${token}/products`)
    .send({ productId, quantity })
    .expect(200);

/** The visit took place: moved into the past and marked "came". */
async function came(appointmentId: string) {
  const past = new Date(Date.now() - 2 * 60 * 60_000);
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: {
      startAt: past,
      endAt: new Date(past.getTime() + 30 * 60_000),
      blockedUntil: new Date(past.getTime() + 30 * 60_000),
    },
  });
  const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
  await ctx
    .http()
    .post(`${base}/appointments/${appointmentId}/status`)
    .set(owner.auth)
    .send({ version: visit.version, status: 'completed' })
    .expect(200);
}

/** Invites `email` as staff for `staffMemberId`, signs them up and accepts. */
async function joinAsStaff(email: string, staffMemberId: string): Promise<SignedInUser> {
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/invitations`)
    .set(owner.auth)
    .send({ email, role: 'staff', locationIds: [locationId], staffMemberId })
    .expect(201);
  const match = ctx.mail.lastTo(email)?.text.match(/\/invite\/(\S+)/);
  if (!match?.[1]) throw new Error(`no invitation sent to ${email}`);
  const user = await signUp(ctx, email, email.split('@')[0]);
  await ctx.http().post(`/v1/invitations/${match[1]}/accept`).set(user.auth).expect(200);
  return user;
}

describe('"Zamówienia": products put aside for visits, in one list (fix 3)', () => {
  it('locks visit prices to their market even across two countries sharing a currency', async () => {
    await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
    await publishMarket(ctx, 'LT', 'EUR', 'Europe/Vilnius');
    const market = { country: 'LV', currency: 'EUR' };
    await ctx.prisma.location.update({ where: { id: locationId }, data: market });
    const { id: productId } = await product('Wosk', 900);
    const url = base + '/products/' + productId;
    await ctx.http().patch(url).set(owner.auth).send({ purchasePriceGrosze: 400 }).expect(200);
    const visit = await book(10, kasiaId);
    await came(visit.id);
    const sell = () =>
      ctx
        .http()
        .post(base + '/appointments/' + visit.id + '/products')
        .set(owner.auth)
        .send({ productId });
    await sell().expect(201);
    await ctx.prisma.location.update({ where: { id: locationId }, data: { country: 'LT' } });
    await sell().expect(409);
    await ctx.http().patch(url).set(owner.auth).send({ priceGrosze: 1500 }).expect(409);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({
      ...market,
      priceGrosze: 900,
      purchasePriceGrosze: 400,
      stockQuantity: 4,
    });
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      { ...market, marketSource: 'product', productId, unitPriceGrosze: 900, unitCostGrosze: 400 },
    ]);
  });

  it('allows handover and return of an earlier reservation but no new sale while suspended', async () => {
    const { id: productId } = await product('Wosk', 4500);
    const visit = await book(10, kasiaId);
    await putAside(visit.token, productId);
    await suspendMarket(ctx);
    await came(visit.id);
    const path = `${base}/appointments/${visit.id}`;
    const denied = await ctx
      .http()
      .post(path + '/products')
      .set(owner.auth)
      .send({ productId })
      .expect(409);
    expectError(denied.body, 'MARKET_UNAVAILABLE');
    const [row] = (await orders('open')).body.orders;
    await ctx.http().post(`${path}/reservations/${row.id}/hand-over`).set(owner.auth).expect(200);
    const history = await ctx
      .http()
      .get(path + '/products')
      .set(owner.auth)
      .expect(200);
    expect(await ctx.prisma.productSale.findMany()).toMatchObject([
      { productId, country: 'PL', currency: 'PLN', marketSource: 'product' },
    ]);
    expect(history.body.sales).toMatchObject([{ productId, quantity: 1, unitPriceGrosze: 4500 }]);
    await ctx
      .http()
      .delete(`${path}/products/${history.body.sales[0].id}`)
      .set(owner.auth)
      .expect(200);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({
      stockQuantity: 5,
    });
  });

  it('says in the visit card that a product is no longer sold, as its hand-over is refused', async () => {
    const { id: productId } = await product('Wosk', 4500);
    const visit = await book(10, kasiaId);
    await putAside(visit.token, productId);
    await came(visit.id);
    const path = `${base}/appointments/${visit.id}/reservations`;
    const card = async () => {
      const { body } = await ctx.http().get(path).set(owner.auth).expect(200);
      expect(registeredResponseSchema('VisitReservations').safeParse(body).error).toBeUndefined();
      return body.reservations[0];
    };
    expect(await card()).toMatchObject({ status: 'reserved', productActive: true });
    await ctx.prisma.product.update({ where: { id: productId }, data: { active: false } });
    const row = await card();
    expect(row).toMatchObject({ status: 'reserved', productActive: false });
    expect((await orders('open')).body.orders[0]).toMatchObject({ canHandOver: false });
    await ctx.http().post(`${path}/${row.id}/hand-over`).set(owner.auth).expect(404);
    await ctx.http().post(`${path}/${row.id}/cancel`).set(owner.auth).expect(200);
  });

  it('lists what waits, hands over once the visit took place and moves it to "done"', async () => {
    const pomade = await product('Pomada', 5900);
    const wax = await product('Wosk', 4500);
    const later = await book(14, kasiaId);
    const first = await book(10, olaId);
    await putAside(later.token, wax.id);
    await putAside(first.token, pomade.id, 2);
    await putAside(first.token, wax.id);

    const open = await orders('open');
    expect(registeredResponseSchema('ShopOrders').safeParse(open.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(open.body.currency).toBe('PLN');
    expect(open.body.openCount).toBe(3);
    // The earliest visit first.
    expect(open.body.orders.map((o: Order) => [o.appointmentId, o.name])).toEqual([
      [first.id, 'Pomada'],
      [first.id, 'Wosk'],
      [later.id, 'Wosk'],
    ]);
    expect(open.body.orders[0]).toMatchObject({
      visitStart: at(10),
      visitDate: day,
      visitTime: '10:00',
      visitStatus: 'confirmed',
      clientName: 'Anna Kowalska',
      clientPhone: '+48600100200',
      staffId: olaId,
      staffName: 'Ola',
      productId: pomade.id,
      quantity: 2,
      unitPriceGrosze: 5900,
      totalGrosze: 11800,
      status: 'reserved',
      afterVisitPickup: false,
      // Before the visit is marked "came" only "Anuluj rezerwację".
      canHandOver: false,
      canCancel: true,
    });
    expect((await orders('done')).body).toMatchObject({ orders: [], openCount: 3 });

    // The visit took place: hand over the pomade the usual way, the wax is taken back.
    await came(first.id);
    const ready = (await orders('open')).body.orders as Order[];
    const pomadeRow = ready.find((o) => o.name === 'Pomada')!;
    const waxRow = ready.find((o) => o.appointmentId === first.id && o.name === 'Wosk')!;
    expect(pomadeRow).toMatchObject({ visitStatus: 'completed', canHandOver: true });
    expect(ready.find((o) => o.appointmentId === later.id)).toMatchObject({
      canHandOver: false,
    });
    await ctx
      .http()
      .post(`${base}/appointments/${first.id}/reservations/${pomadeRow.id}/hand-over`)
      .set(owner.auth)
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${first.id}/reservations/${waxRow.id}/cancel`)
      .set(owner.auth)
      .expect(200);

    const after = await orders('open');
    expect(after.body.openCount).toBe(1);
    expect(after.body.orders.map((o: Order) => o.appointmentId)).toEqual([later.id]);
    const done = await orders('done');
    expect(done.body.openCount).toBe(1);
    // The latest change first; nothing more to do on them.
    expect(done.body.orders.map((o: Order) => [o.name, o.status])).toEqual([
      ['Wosk', 'cancelled'],
      ['Pomada', 'handed'],
    ]);
    expect(done.body.orders.every((o: Order) => !o.canHandOver && !o.canCancel)).toBe(true);
  });

  it('a cancelled visit no longer holds anything; a row older than 30 days leaves "done"', async () => {
    const pomade = await product('Pomada', 5900);
    const visit = await book(10, kasiaId);
    const old = await book(12, kasiaId);
    await putAside(visit.token, pomade.id);
    await putAside(old.token, pomade.id);
    await ctx
      .http()
      .post(`/v1/public/appointments/${visit.token}/cancel`)
      .send({})
      .expect((res) => expect(res.status).toBeLessThan(300));
    expect((await orders('open')).body.orders.map((o: Order) => o.appointmentId)).toEqual([old.id]);

    const row = (await orders('open')).body.orders[0] as Order;
    await ctx
      .http()
      .post(`${base}/appointments/${old.id}/reservations/${row.id}/cancel`)
      .set(owner.auth)
      .expect(200);
    expect((await orders('done')).body.orders).toHaveLength(1);
    await ctx.prisma
      .$executeRaw`UPDATE product_reservation SET updated_at = now() - interval '31 days' WHERE id = ${row.id}::uuid`;
    expect((await orders('done')).body.orders).toEqual([]);
  });

  it('a specialist sees only their own visits, without the phone; others and a wrong status are refused', async () => {
    const pomade = await product('Pomada', 5900);
    const kasiaVisit = await book(10, kasiaId);
    const olaVisit = await book(12, olaId);
    await putAside(kasiaVisit.token, pomade.id);
    await putAside(olaVisit.token, pomade.id);
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);

    const own = await orders('open', kasia.auth);
    expect(own.body.openCount).toBe(1);
    expect(own.body.orders).toHaveLength(1);
    expect(own.body.orders[0]).toMatchObject({
      appointmentId: kasiaVisit.id,
      clientName: 'Anna Kowalska',
      clientPhone: null,
      staffName: 'Kasia',
      canCancel: true,
    });

    // Another salon's owner does not see this location.
    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx
      .http()
      .get(`/v1/organizations/${other.orgId}/locations/${locationId}/shop/reservations`)
      .set(stranger.auth)
      .expect(404);
    await ctx.http().get(`${base}/shop/reservations`).set(stranger.auth).expect(404);

    const wrong = await ctx
      .http()
      .get(`${base}/shop/reservations?status=all`)
      .set(owner.auth)
      .expect(400);
    expectError(wrong.body, 'VALIDATION_ERROR');
  });
});

describe('sale specialist (V14)', () => {
  async function recommendation(bookLater: boolean, complete = true) {
    const { id: productId } = await product('Pomada', 4500);
    const first = await book(10, kasiaId);
    await came(first.id);
    await ctx
      .http()
      .put(`${base}/appointments/${first.id}/used-products/${productId}`)
      .set(owner.auth)
      .send({ used: true })
      .expect(200);
    const booked = bookLater ? null : await book(12, olaId);
    await ctx
      .http()
      .post(`/v1/public/appointments/${first.token}/products/next`)
      .send({ productId })
      .expect(200);
    const next = booked ?? (await book(12, olaId));
    const [order] = (await orders('open')).body.orders;
    expect(order).toMatchObject({
      appointmentId: next.id,
      staffName: 'Ola',
      saleStaffId: kasiaId,
      saleStaffName: 'Kasia',
      saleId: null,
    });
    if (complete) await came(next.id);
    const path = `${base}/appointments/${next.id}`;
    return { path, next, productId, hand: `${path}/reservations/${order.id}/hand-over` };
  }

  it.each([false, true])(
    'keeps the original recommendation through hand-over (book later: %s)',
    async (later) => {
      const { hand, next, path } = await recommendation(later);
      const ola = await joinAsStaff('ola@example.com', olaId);
      await ctx.http().post(hand).set(ola.auth).send({ saleStaffId: null }).expect(403);
      const result = await ctx.http().post(hand).set(ola.auth).expect(200);
      const [line] = result.body.reservations;
      expect(line).toMatchObject({ status: 'handed', saleStaffId: kasiaId });
      expect(line).not.toHaveProperty('earnsProductCommission');
      const sale = await ctx.prisma.productSale.findUniqueOrThrow({ where: { id: line.saleId } });
      expect(sale).toMatchObject({
        appointmentId: next.id,
        saleStaffId: kasiaId,
        unitPriceGrosze: 4500,
      });
      expect((await orders('done')).body.orders).toMatchObject([
        { saleId: sale.id, saleStaffId: kasiaId },
      ]);
      expect(
        (
          await ctx
            .http()
            .get(path + '/products')
            .set(ola.auth)
            .expect(200)
        ).body,
      ).toMatchObject({
        sales: [{ saleStaffName: 'Kasia' }],
        totalGrosze: 4500,
      });
    },
  );

  it('pays the recommender after cancellation, transfer and hand-over at another visit', async () => {
    const { next, productId } = await recommendation(false, false);
    await ctx
      .http()
      .post(`/v1/public/appointments/${next.token}/cancel`)
      .set('Idempotency-Key', 'cancel-recommended')
      .send({})
      .expect(200);
    const fresh = await book(14, olaId);
    const moved = await putAside(fresh.token, productId);
    const [reservation] = moved.body.reservations;
    await came(fresh.id);
    await ctx.prisma.staffMember.update({
      where: { id: kasiaId },
      data: { productCommissionPermille: 125 },
    });
    const paid = await ctx.prisma.appointment.update({
      where: { id: fresh.id },
      data: { paidAt: new Date(), paymentMethod: 'cash' },
    });
    const date = localToday(paid.startAt.getTime(), TZ);
    const handed = await ctx
      .http()
      .post(`${base}/appointments/${fresh.id}/reservations/${reservation.id}/hand-over`)
      .set(owner.auth)
      .expect(200);
    expect(handed.body.reservations).toMatchObject([{ status: 'handed', saleStaffId: kasiaId }]);
    const report = await ctx
      .http()
      .get(base + '/reports')
      .query({ from: date, to: date })
      .set(owner.auth)
      .expect(200);
    expect(report.body.products.staff).toMatchObject([{ id: kasiaId }]);
    expect(report.body.payouts).toContainEqual(
      expect.objectContaining({ staffId: kasiaId, productCommissionGrosze: 563 }),
    );
  });

  it('restores either inactive original specialist only from an unassigned sale', async () => {
    const { hand, path } = await recommendation(false);
    const handed = await ctx.http().post(hand).set(owner.auth).expect(200);
    const url = path + '/products/' + handed.body.reservations[0].saleId;
    await ctx.prisma.staffMember.updateMany({ where: { locationId }, data: { active: false } });
    const choose = (saleStaffId: string | null) =>
      ctx.http().patch(url).set(owner.auth).send({ saleStaffId });
    await choose(olaId).expect(404);
    for (const id of [olaId, kasiaId]) {
      await choose(null).expect(200);
      const restored = await choose(id).expect(200);
      expect(restored.body.sales).toMatchObject([{ saleStaffId: id }]);
    }
  });

  it('only the owner can override at hand-over, at the till or after sale, and only within the salon', async () => {
    const { hand, path, productId } = await recommendation(false);
    const member = await joinAsStaff('staff@example.com', olaId);
    const handed = await ctx
      .http()
      .post(hand)
      .set(owner.auth)
      .send({ saleStaffId: null })
      .expect(200);
    const [row] = handed.body.reservations;
    expect(row).toMatchObject({ saleStaffId: null, saleStaffName: null });
    const saleUrl = path + '/products/' + row.saleId;
    for (const data of [{}, { staffAccess: 'reception' as const }, { role: 'manager' as const }]) {
      await ctx.prisma.membership.updateMany({ where: { userId: member.userId }, data });
      await ctx.http().patch(saleUrl).set(member.auth).send({ saleStaffId: olaId }).expect(403);
      await ctx
        .http()
        .post(path + '/products')
        .set(member.auth)
        .send({ productId, saleStaffId: null })
        .expect(403);
    }
    await ctx.http().patch(saleUrl).set(owner.auth).send({}).expect(400);
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const foreign = await ctx.prisma.staffMember.create({
      data: { locationId: other.locationId, displayName: 'Other' },
    });
    await ctx.http().patch(saleUrl).set(owner.auth).send({ saleStaffId: foreign.id }).expect(404);
    expect(
      await ctx.prisma.productSale.findUniqueOrThrow({ where: { id: row.saleId } }),
    ).toMatchObject({
      saleStaffId: null,
      withoutStaff: true,
    });
    const inactive = await ctx.prisma.staffMember.create({
      data: { locationId, displayName: 'Inactive', active: false },
    });
    await ctx.http().patch(saleUrl).set(owner.auth).send({ saleStaffId: inactive.id }).expect(404);
    await ctx.http().patch(saleUrl).set(owner.auth).send({ saleStaffId: olaId }).expect(200);
    expect((await orders('done')).body.orders).toMatchObject([
      { saleStaffId: olaId, saleStaffName: 'Ola' },
    ]);
    expect(
      await ctx.prisma.auditLog.findMany({
        where: { action: 'product_sale.staff_changed', entityId: row.saleId },
        orderBy: { createdAt: 'asc' },
      }),
    ).toMatchObject([
      { actorUserId: owner.userId, metadata: { previousStaffId: kasiaId, saleStaffId: null } },
      { actorUserId: owner.userId, metadata: { previousStaffId: null, saleStaffId: olaId } },
    ]);

    await ctx.prisma.staffMember.update({
      where: { id: olaId },
      data: { active: false, userId: null },
    });
    expect((await orders('done')).body.orders).toMatchObject([
      { saleStaffId: olaId, saleStaffName: 'Ola' },
    ]);
  });

  it('credits a sale-only specialist in reports, own statement and CSV without moving the bill', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    const ola = await joinAsStaff('ola@example.com', olaId);
    await ctx.prisma.membership.updateMany({
      where: { role: 'staff' },
      data: { permissionOverrides: { viewOwnEarnings: true } },
    });
    await ctx.prisma.staffMember.update({
      where: { id: kasiaId },
      data: { productCommissionPermille: 125 },
    });
    await ctx.prisma.staffMember.update({
      where: { id: olaId },
      data: { productCommissionPermille: 200 },
    });
    const visit = await book(11, olaId);
    await came(visit.id);
    // The booked slot can be next month. Keep this paid visit in the current statement.
    const startAt = new Date(zonedToInstant(localToday(Date.now(), TZ), 11 * 60, TZ));
    const endAt = new Date(startAt.getTime() + 30 * 60_000);
    const paid = await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: {
        startAt,
        endAt,
        blockedUntil: endAt,
        paidAt: new Date(),
        paymentMethod: 'cash',
      },
    });
    const date = localToday(paid.startAt.getTime(), TZ);
    const { id: productId } = await product('Pomada', 4500);
    const sales = `${base}/appointments/${visit.id}/products`;
    const sale = await ctx
      .http()
      .post(sales)
      .set(owner.auth)
      .send({ productId, saleStaffId: kasiaId })
      .expect(201);
    const url = sales + '/' + sale.body.sales[0].id;
    const period = { from: date, to: date };
    const report = async (auth = owner.auth) =>
      (
        await ctx
          .http()
          .get(base + '/reports')
          .query(period)
          .set(auth)
          .expect(200)
      ).body;
    const summary = async (auth = owner.auth) =>
      (
        await ctx
          .http()
          .get(base + '/reports/day-summary')
          .query({ date })
          .set(auth)
          .expect(200)
      ).body;
    const csv = async (type: string, auth = owner.auth) =>
      (
        await ctx
          .http()
          .get(base + '/reports/' + type + '-csv')
          .query(period)
          .set(auth)
          .buffer(true)
          .parse((res, done) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (text += chunk));
            res.on('end', () => done(null, text));
          })
          .expect(200)
      ).body;
    const own = await report(kasia.auth);
    expect(own.totals.visits).toBe(0);
    expect(own.products).toMatchObject({ totalGrosze: 4500, staff: [{ id: kasiaId }] });
    expect(own.payouts).toMatchObject([
      { staffId: kasiaId, productsGrosze: 4500, productCommissionGrosze: 563, payoutGrosze: 563 },
    ]);
    expect((await report(ola.auth)).products.quantity).toBe(0);
    expect((await summary(kasia.auth)).staff).toMatchObject([
      { id: kasiaId, services: [], productsQuantity: 1, payoutGrosze: 563 },
    ]);
    expect((await summary(ola.auth)).staff).toMatchObject([
      { id: olaId, productsQuantity: 0, payoutGrosze: 0 },
    ]);
    expect(await summary()).toMatchObject({ totalGrosze: 12500, ownerShareGrosze: 11937 });
    const statement = await ctx
      .http()
      .get(base + '/my-statement')
      .query({ month: date.slice(0, 7) })
      .set(kasia.auth)
      .expect(200);
    expect(statement.body).toMatchObject({ productsGrosze: 4500, payoutGrosze: 563 });
    expect(await csv('payout')).toContain('Kasia;0;0;0,00;;;45,00;12,5;5,63;0,00;5,63');
    expect(await csv('products', kasia.auth)).toContain(';Kasia;Pomada;');
    expect(await csv('products', ola.auth)).not.toContain('Pomada');
    await ctx.http().patch(url).set(owner.auth).send({ saleStaffId: olaId }).expect(200);
    expect((await report(ola.auth)).payouts).toMatchObject([{ productCommissionGrosze: 900 }]);
    expect((await report(kasia.auth)).payouts).toEqual([]);
    await ctx.http().patch(url).set(owner.auth).send({ saleStaffId: null }).expect(200);
    expect(await summary()).toMatchObject({
      totalGrosze: 12500,
      ownerShareGrosze: 12500,
      unassignedProductsGrosze: 4500,
    });
    expect((await report()).products).toMatchObject({ totalGrosze: 4500, staff: [] });
    expect((await report(ola.auth)).products.quantity).toBe(0);
    expect(await csv('products')).toContain(';;Pomada;');
    expect(await ctx.prisma.appointment.findUnique({ where: { id: visit.id } })).toEqual(paid);
    await ctx.http().patch(url).set(owner.auth).send({ saleStaffId: kasiaId }).expect(200);
    await ctx.http().delete(url).set(owner.auth).expect(200);
    expect((await report()).products.totalGrosze).toBe(0);
    expect((await summary(kasia.auth)).staff).toEqual([]);
    expect(await ctx.prisma.product.findUnique({ where: { id: productId } })).toMatchObject({
      stockQuantity: 5,
    });
  }, 20000);
});

describe('reservation handover and history (E043)', () => {
  async function ready() {
    const { id: productId } = await product('Wosk', 4500);
    const visit = await book(10, kasiaId);
    const { body } = await putAside(visit.token, productId, 2);
    const id = body.reservations[0].id as string;
    await came(visit.id);
    const path = `${base}/appointments/${visit.id}/reservations/${id}`;
    return { productId, visit, id, path, hand: `${path}/hand-over` };
  }

  it('keeps the oldest handover when 200 more rows enter the 30-day history', async () => {
    const { id, visit, productId, hand } = await ready();
    await ctx.http().post(hand).set(owner.auth).expect(200);
    await ctx.prisma.productReservation.update({
      where: { id },
      data: { updatedAt: new Date(Date.now() - 60_000) },
    });
    await ctx.prisma.productReservation.createMany({
      data: Array.from({ length: 200 }, () => ({
        locationId,
        appointmentId: visit.id,
        productId,
        name: 'Wosk',
        quantity: 1,
        unitPriceGrosze: 4500,
        status: 'handed' as const,
      })),
    });
    const history = (await orders('done')).body.orders as Order[];
    expect(history).toHaveLength(201);
    expect(history.at(-1)).toMatchObject({ id, status: 'handed' });
  });

  it('records one sale and one stock movement for ten concurrent handovers', async () => {
    const { productId, visit, id, hand } = await ready();
    const attempts = await Promise.all(
      Array.from({ length: 10 }, () => ctx.http().post(hand).set(owner.auth)),
    );
    expect(attempts.filter((r) => r.status === 200)).toHaveLength(1);
    for (const failed of attempts.filter((r) => r.status !== 200)) {
      expect(failed.status).toBe(409);
      expectError(failed.body, 'NOT_RESERVED');
    }
    const sales = await ctx.prisma.productSale.findMany({ where: { productId } });
    expect(sales).toMatchObject([{ appointmentId: visit.id, quantity: 2 }]);
    expect((await orders('done')).body.orders).toMatchObject([
      { id, status: 'handed', saleId: sales[0]!.id },
    ]);
    expect(
      await ctx.prisma.stockMovement.findMany({ where: { productId, kind: 'sale' } }),
    ).toMatchObject([{ change: -2, quantityAfter: 3 }]);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({
      stockQuantity: 3,
    });
  });

  it('refuses a concurrent client cancellation once the visit is completed', async () => {
    const { visit, id, hand } = await ready();
    const [, cancel] = await Promise.all([
      ctx.http().post(hand).set(owner.auth).expect(200),
      ctx.http().delete(`/v1/public/appointments/${visit.token}/products/${id}`).expect(409),
    ]);
    expectError(cancel.body, 'TOO_LATE_TO_CHANGE');
    expect((await orders('done')).body.orders).toMatchObject([{ id, status: 'handed' }]);
    expect(await ctx.prisma.productSale.count()).toBe(1);
  });

  it("keeps another branch's reservations unavailable to a manager before and after handover", async () => {
    const { id, hand, productId } = await ready();
    const branch = await ctx.prisma.location.create({
      data: {
        organizationId: orgId,
        name: 'Other',
        slug: 'other',
        country: 'PL',
        addressLine: 'Rynek 1',
        city: 'Warszawa',
        postalCode: '00-001',
      },
    });
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: manager.userId,
        role: 'manager',
        locations: { create: [{ locationId: branch.id }] },
      },
    });
    await ctx.http().post(hand).set(manager.auth).expect(404);
    expect((await orders('open')).body.orders).toMatchObject([{ id, status: 'reserved' }]);
    expect(await ctx.prisma.productSale.count()).toBe(0);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({
      stockQuantity: 5,
    });
    await ctx.http().post(hand).set(owner.auth).expect(200);
    await ctx.http().post(hand).set(manager.auth).expect(404);
    expect(await ctx.prisma.productSale.count()).toBe(1);
  });

  it('lets the salon release a reservation after erasure without showing the old contacts', async () => {
    const { id, path } = await ready();
    const customer = await ctx.prisma.customer.findFirstOrThrow({
      where: { organizationId: orgId },
    });
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
    const open = await orders('open');
    expect(open.body.orders).toMatchObject([{ id, canCancel: true }]);
    expect(open.text).not.toContain(customer.name);
    expect(open.text).not.toContain(customer.phone);
    await ctx.http().post(`${path}/cancel`).set(owner.auth).expect(200);
    expect((await orders('open')).body.openCount).toBe(0);
    const done = await orders('done');
    expect(done.body.orders).toMatchObject([{ id, status: 'cancelled' }]);
    expect(done.text).not.toContain(customer.name);
    expect(done.text).not.toContain(customer.phone);
  });

  it('rejects an unsupported pickup code without making a sale', async () => {
    const { hand } = await ready();
    await ctx.http().post(hand).set(owner.auth).send({ code: ' AbC ' }).expect(400);
    expect(await ctx.prisma.productSale.count()).toBe(0);
  });
});
