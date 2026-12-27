import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const tz = 'Europe/Warsaw';
const client = {
  name: 'Anna FP',
  phone: '+48600100277',
  email: 'anna-fp@example.com',
  locale: 'pl',
  acceptTerms: true,
};
const price = 3500;
let ctx: TestContext;
let owner: SignedInUser;
let base: string;
let slug: string;
let day: string;
let cut: string;
let beard: string;
let wax: string;
type Specialist = { id: string; auth: SignedInUser['auth'] };
let kasia: Specialist;
let ola: Specialist;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner-fp@example.com');
  const location = await createOrgWithLocation(ctx, owner, 'Salon FP');
  slug = location.slug;
  base = `/v1/organizations/${location.orgId}/locations/${location.locationId}`;
  day = addDays(localToday(Date.now(), tz), 3);
  const settings = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: settings.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  async function createService(name: string) {
    return (
      await ctx
        .http()
        .post(`${base}/services`)
        .set(owner.auth)
        .send({ name, durationMinutes: 30, priceGrosze: 8000 })
        .expect(201)
    ).body.id as string;
  }
  cut = await createService('Strzyżenie');
  beard = await createService('Broda');
  async function specialist(displayName: string): Promise<Specialist> {
    const user = await signUp(ctx, `${displayName.toLowerCase()}@example.com`);
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName, serviceIds: [cut, beard] })
      .expect(201);
    await ctx.prisma.membership.create({
      data: {
        organizationId: location.orgId,
        userId: user.userId,
        role: 'staff',
        staffAccess: 'specialist',
        locations: { create: { locationId: location.locationId } },
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: staff.body.id },
      data: { userId: user.userId },
    });
    await ctx
      .http()
      .put(`${base}/staff/${staff.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    return { id: staff.body.id, auth: user.auth };
  }
  kasia = await specialist('Kasia');
  ola = await specialist('Ola');
  wax = (
    await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name: 'Wosk FP', priceGrosze: price, stockQuantity: 2, inSalonShop: true })
      .expect(201)
  ).body.id;
});

const at = (hour: number) => new Date(zonedToInstant(day, hour * 60, tz)).toISOString();
async function confirm(start: string, staff: Specialist, serviceId: string) {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ start, staffId: staff.id, serviceId })
    .expect(201);
  const url = `/v1/public/holds/${hold.body.holdId}`;
  const holdToken = hold.body.holdToken as string;
  await ctx
    .http()
    .post(`${url}/code`)
    .send({ holdToken, ...client })
    .expect(202);
  const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
  expect(code).toBeDefined();
  return ctx.http().post(`${url}/confirm`).send({ holdToken, code });
}

async function book(hour: number, staff = kasia, service = cut) {
  const res = await confirm(at(hour), staff, service);
  expect(res.status, JSON.stringify(res.body.error)).toBe(200);
  return {
    id: res.body.appointment.id as string,
    url: `/v1/public/appointments/${res.body.manageToken}`,
  };
}
type Visit = Awaited<ReturnType<typeof book>>;

async function reserve(visit: Visit, quantity = 2): Promise<string> {
  const res = await ctx
    .http()
    .post(`${visit.url}/products`)
    .send({ productId: wax, quantity })
    .expect(200);
  return res.body.reservations[0].id;
}
function reservation(id: string, quantity: number, status: 'reserved' | 'cancelled' = 'reserved') {
  return expect.objectContaining({ id, productId: wax, quantity, unitPriceGrosze: price, status });
}
async function stock(held: number) {
  const list = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
  expect(list.body.products).toEqual([expect.objectContaining({ id: wax, stockQuantity: 2 })]);
  expect(list.body.reserved).toEqual(held ? [{ productId: wax, quantity: held }] : []);
  const shop = await ctx.http().get(`/v1/public/locations/${slug}/products`).expect(200);
  expect(shop.body.products).toEqual([expect.objectContaining({ id: wax, available: held < 2 })]);
}

// Read fresh data as each viewer, including the calendar of the other specialist.
async function visitState(
  visit: Visit,
  start: string,
  staff: Specialist,
  serviceId: string,
  status = 'confirmed',
) {
  const expected = {
    id: visit.id,
    start,
    staff: { id: staff.id },
    service: { id: serviceId },
    status,
  };
  const publicView = await ctx.http().get(visit.url).expect(200);
  expect(publicView.body).toMatchObject(expected);
  const date = localToday(Date.parse(start), tz);
  for (const viewer of [owner, kasia, ola]) {
    const calendar = await ctx
      .http()
      .get(`${base}/calendar`)
      .query({ from: date, to: date })
      .set(viewer.auth)
      .expect(200);
    const matches = calendar.body.appointments.filter((row: { id: string }) => row.id === visit.id);
    if (viewer === owner || viewer === staff) {
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject(expected);
    } else {
      // The colleague sees the visit without what is put aside; a cancelled one not at all.
      const gone = status === 'cancelled';
      expect(matches).toHaveLength(gone ? 0 : 1);
      if (!gone) expect(matches[0]).toMatchObject({ ...expected, reservedProducts: [] });
      await ctx
        .http()
        .get(`${base}/appointments/${visit.id}/reservations`)
        .set(viewer.auth)
        .expect(gone ? 404 : 403);
    }
  }
}

async function cards(
  visit: Visit,
  staff: Specialist,
  rows: ReturnType<typeof reservation>[],
  toHand: number,
) {
  for (const viewer of [owner, staff]) {
    const card = await ctx
      .http()
      .get(`${base}/appointments/${visit.id}/reservations`)
      .set(viewer.auth)
      .expect(200);
    expect(card.body).toMatchObject({ reservations: rows, toHandGrosze: toHand });
  }
}
// The visit-card status immediately after cancellation is recorded in the package 48 findings.
// Orders awaiting handover must disappear from both staff views as soon as the visit is cancelled.
async function openOrders(staff: Specialist, rows: ReturnType<typeof reservation>[]) {
  for (const viewer of [owner, staff]) {
    const orders = await ctx
      .http()
      .get(`${base}/shop/reservations`)
      .query({ status: 'open' })
      .set(viewer.auth)
      .expect(200);
    expect(orders.body).toMatchObject({ openCount: rows.length, orders: rows });
  }
}
async function products(visit: Visit, rows: ReturnType<typeof reservation>[]) {
  const res = await ctx.http().get(`${visit.url}/products`).expect(200);
  expect(res.body.reservations).toEqual(rows);
}
async function salonAction(visit: Visit, action: 'cancel' | 'reschedule', fields: object) {
  const url = `${base}/appointments/${visit.id}`;
  const detail = await ctx.http().get(url).set(owner.auth).expect(200);
  return ctx
    .http()
    .post(`${url}/${action}`)
    .set(owner.auth)
    .send({ version: detail.body.version, ...fields })
    .expect(200);
}

describe('FP: a client changes plans with products waiting at the salon', () => {
  it.each(['client', 'salon'] as const)(
    '%s changes the time, then the specialist, keeping the same two pieces',
    async (actor) => {
      const visit = await book(10);
      const row = reservation(await reserve(visit), 2);
      for (const [hour, staff] of [
        [11, kasia],
        [11, ola],
      ] as const) {
        const fields = { start: at(hour), staffId: staff.id };
        if (actor === 'client')
          await ctx.http().post(`${visit.url}/reschedule`).send(fields).expect(200);
        else await salonAction(visit, 'reschedule', fields);
        await visitState(visit, at(hour), staff, cut);
        await products(visit, [row]);
        await cards(visit, staff, [row], 2 * price);
        await stock(2);
      }
    },
  );

  it.each(['client', 'salon'] as const)(
    '%s cancels; booking another service only takes stock when the client moves the product',
    async (actor) => {
      const old = await book(10);
      const oldId = await reserve(old);
      await openOrders(kasia, [reservation(oldId, 2)]);
      if (actor === 'client') await ctx.http().post(`${old.url}/cancel`).send({}).expect(200);
      else await salonAction(old, 'cancel', { reason: 'Zmiana planów' });
      await visitState(old, at(10), kasia, cut, 'cancelled');
      await openOrders(kasia, []);
      await stock(0);
      // The old link still offers these pieces for rebooking.
      await products(old, [expect.objectContaining({ id: oldId, productId: wax, quantity: 2 })]);
      const next = await book(14, ola, beard);
      await visitState(next, at(14), ola, beard);
      await products(next, []);
      await cards(next, ola, [], 0);
      await stock(0);
      const nextId = await reserve(next);
      await products(old, []);
      await cards(old, kasia, [reservation(oldId, 2, 'cancelled')], 0);
      await products(next, [reservation(nextId, 2)]);
      await cards(next, ola, [reservation(nextId, 2)], 2 * price);
      await stock(2);
      await ctx.http().delete(`${next.url}/products/${nextId}`).expect(200);
      await products(next, []);
      await visitState(next, at(14), ola, beard);
      await cards(next, ola, [reservation(nextId, 2, 'cancelled')], 0);
      await stock(0);
    },
  );

  it('keeps a deferred choice without holding stock, then attaches it to the next booked visit once', async () => {
    const old = await book(10);
    const past = new Date(Date.now() - 3 * 3600_000);
    const end = new Date(past.getTime() + 30 * 60_000);
    const visit = await ctx.prisma.appointment.update({
      where: { id: old.id },
      data: { startAt: past, endAt: end, blockedUntil: end },
    });
    await ctx
      .http()
      .post(`${base}/appointments/${old.id}/status`)
      .set(owner.auth)
      .send({ version: visit.version, status: 'completed' })
      .expect(200);
    await ctx
      .http()
      .put(`${base}/appointments/${old.id}/used-products/${wax}`)
      .set(kasia.auth)
      .send({ used: true })
      .expect(200);
    for (let tap = 0; tap < 2; tap++) {
      const saved = await ctx
        .http()
        .post(`${old.url}/products/next`)
        .send({ productId: wax })
        .expect(200);
      expect(saved.body).toMatchObject({
        nextVisit: null,
        products: [{ id: wax, reservedForNext: true }],
      });
    }
    await visitState(old, past.toISOString(), kasia, cut, 'completed');
    await cards(old, kasia, [], 0);
    await stock(0);
    const next = await book(13, ola, beard);
    const view = await ctx.http().get(`${next.url}/products`).expect(200);
    const row = reservation(view.body.reservations[0]?.id, 1);
    expect(view.body.reservations).toEqual([row]);
    await visitState(next, at(13), ola, beard);
    await cards(next, ola, [row], price);
    const another = await book(15);
    await products(another, []);
    await cards(another, kasia, [], 0);
    await stock(1);
  });

  it('counts an accepted late cancellation once and enforces the phone-only rule on rebooking', async () => {
    await ctx
      .http()
      .put(`${base}/cancellation-guard`)
      .set(owner.auth)
      .send({
        version: 0,
        enabled: true,
        maxChanges: null,
        windowHours: 168,
        lateCancelMinutes: 7 * 24 * 60,
        maxNoShows: null,
        action: 'phone_only',
      })
      .expect(200);
    const visit = await book(10);
    await reserve(visit);
    await ctx.http().post(`${visit.url}/cancel`).send({}).expect(200);
    await visitState(visit, at(10), kasia, cut, 'cancelled');
    await openOrders(kasia, []);
    await stock(0);
    const marked = await ctx
      .http()
      .get(`${base}/cancellation-guard/clients`)
      .set(owner.auth)
      .expect(200);
    expect(marked.body.items).toMatchObject([{ lateCancellations: 1, reasons: ['late_cancel'] }]);
    const refused = await confirm(at(14), ola, beard);
    expect(refused.status).toBe(403);
    expectError(refused.body, 'BOOKING_PHONE_ONLY');
    await stock(0);
  });

  it('a change attempted past the online deadline leaves the visit and its stock intact', async () => {
    const visit = await book(10);
    const row = reservation(await reserve(visit), 2);
    const start = new Date(Date.now() + 30 * 60_000);
    const end = new Date(start.getTime() + 30 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt: start, endAt: end, blockedUntil: end },
    });
    const refused = await ctx.http().post(`${visit.url}/cancel`).send({}).expect(409);
    expectError(refused.body, 'TOO_LATE_TO_CHANGE');
    await visitState(visit, start.toISOString(), kasia, cut);
    await products(visit, [row]);
    await cards(visit, kasia, [row], 2 * price);
    await stock(2);
  });
});
