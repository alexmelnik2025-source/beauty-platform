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
