import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { suspendMarket } from './country-fixture';
import { OutboxService } from '../src/booking/outbox.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { pushMessage } from '../src/push/push-texts';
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
 * "Dodaj produkt do wizyty" (owner 06.12.2026): the client chooses salon products while booking;
 * once the visit is booked they are put aside for it (picked up and paid for in the salon) and
 * the salon is told to put them aside. A product that cannot be put aside never fails the booking.
 */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.client@example.com';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: ANNA,
  locale: 'pl',
  acceptTerms: true,
};

interface Salon {
  owner: SignedInUser;
  base: string;
  slug: string;
  serviceId: string;
  staffId: string;
}

let ctx: TestContext;
let salon: Salon;
let other: Salon;
let day: string;

async function setupSalon(ownerEmail: string, orgName: string): Promise<Salon> {
  const owner = await signUp(ctx, ownerEmail);
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, orgName);
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id as string;
  const staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id as string;
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  return { owner, base, slug, serviceId, staffId };
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setupSalon('owner@example.com', 'Barber');
  other = await setupSalon('other@example.com', 'Other Barber');
  day = addDays(localToday(Date.now(), TZ), 3);
});

const shape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error?.issues ?? []).toEqual([]);

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

const product = async (s: Salon, body: object) =>
  (await ctx.http().post(`${s.base}/products`).set(s.owner.auth).send(body).expect(201)).body
    .id as string;

async function hold(hh: number) {
  return (
    await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId: salon.serviceId, staffId: salon.staffId, start: at(hh) })
      .expect(201)
  ).body as { holdId: string; holdToken: string };
}

/** Books online with the email code, sending `extra` with the confirm step. */
async function book(hh: number, extra: object, status = 200) {
  const h = await hold(hh);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...CLIENT })
    .expect(202);
  return ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/confirm`)
    .send({ holdToken: h.holdToken, code: lastCode(ANNA), ...extra })
    .expect(status);
}

const reservations = (appointmentId: string) =>
  ctx.prisma.productReservation.findMany({
    where: { appointmentId },
    orderBy: { createdAt: 'asc' },
  });

async function salonEmail(): Promise<string> {
  await ctx.app.get(OutboxService).drain();
  const mail = ctx.mail.lastTo('owner@example.com');
  expect(mail?.subject).toContain('Nowa rezerwacja online');
  return mail!.text;
}

describe('"Dodaj produkt do wizyty": products chosen while booking', () => {
  it('still confirms the visit when purchases are suspended, including with a product chosen', async () => {
    const productId = await product(salon, { name: 'Wosk', priceGrosze: 3500, inSalonShop: true });
    await suspendMarket(ctx);
    const item = { productId, quantity: 1 };
    const res = await book(10, { products: [item] });
    shape('BookingConfirmed', res.body);
    expect(res.body.appointment.status).toBe('confirmed');
    expect(res.body.products).toEqual([{ ...item, status: 'not_available' }]);
    const url = `/v1/public/appointments/${res.body.manageToken}/products`;
    const denied = await ctx.http().post(url).send(item).expect(409);
    expectError(denied.body, 'MARKET_UNAVAILABLE');
    expect((await ctx.http().get(url).expect(200)).body.reservations).toEqual([]);
    expect(await reservations(res.body.appointment.id)).toEqual([]);
    expect((await book(11, {})).body.appointment.status).toBe('confirmed');
  });

  it('puts the chosen products aside, tells the salon and shows them in the calendar', async () => {
    const pomade = await product(salon, {
      name: 'Pomada X',
      priceGrosze: 5900,
      stockQuantity: 3,
      inSalonShop: true,
    });
    // Not counted in stock: always available.
    const shampoo = await product(salon, { name: 'Szampon', priceGrosze: 3500, inSalonShop: true });

    const res = await book(10, {
      products: [
        { productId: pomade, quantity: 2 },
        { productId: shampoo }, // quantity defaults to 1
      ],
    });
    shape('BookingConfirmed', res.body);
    expect(res.body.appointment.status).toBe('confirmed');
    const rows = await reservations(res.body.appointment.id);
    expect(res.body.products).toEqual([
      {
        productId: pomade,
        quantity: 2,
        status: 'reserved',
        reservationId: rows.find((r) => r.productId === pomade)!.id,
        name: 'Pomada X',
        unitPriceGrosze: 5900,
      },
      {
        productId: shampoo,
        quantity: 1,
        status: 'reserved',
        reservationId: rows.find((r) => r.productId === shampoo)!.id,
        name: 'Szampon',
        unitPriceGrosze: 3500,
      },
    ]);
    expect(rows.map((r) => [r.name, r.quantity, r.status, r.afterVisitPickup])).toEqual(
      expect.arrayContaining([
        ['Pomada X', 2, 'reserved', false],
        ['Szampon', 1, 'reserved', false],
      ]),
    );
    // The same reservations as "Odbiorę przy wizycie": the client sees them by the visit link.
    const visit = await ctx
      .http()
      .get(`/v1/public/appointments/${res.body.manageToken}/products`)
      .expect(200);
    expect(visit.body.totalGrosze).toBe(2 * 5900 + 3500);
    // Held from others: 1 of 3 pieces left to put aside.
    const list = await ctx.http().get(`${salon.base}/products`).set(salon.owner.auth).expect(200);
    expect(list.body.reserved).toEqual(
      expect.arrayContaining([{ productId: pomade, quantity: 2 }]),
    );

    // The salon's new-booking email asks to put them aside.
    const text = await salonEmail();
    expect(text).toMatch(/Klient chce kupić: (Pomada X ×2, Szampon ×1|Szampon ×1, Pomada X ×2)/);
    expect(text).toContain('odłóż dla niego');
    // The client's confirmation does not carry the salon's line.
    expect(ctx.mail.lastTo(ANNA)?.text).not.toContain('Klient chce kupić');

    // The bell and the push of the new booking list them too.
    const feed = await ctx.http().get('/v1/me/notifications').set(salon.owner.auth).expect(200);
    const booked = feed.body.find((n: { type: string }) => n.type === 'appointment.booked');
    expect(booked.data.products).toEqual(expect.arrayContaining(['Pomada X ×2', 'Szampon ×1']));
    expect(pushMessage('pl', booked).body).toContain('Odłóż: ');

    // The business calendar shows what waits for the client on the visit.
    const calendar = await ctx
      .http()
      .get(`${salon.base}/appointments`)
      .query({ from: day, to: day })
      .set(salon.owner.auth)
      .expect(200);
    shape('AppointmentList', calendar.body);
    expect(calendar.body[0].reservedProducts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: pomade, name: 'Pomada X', quantity: 2 }),
        expect.objectContaining({ productId: shampoo, name: 'Szampon', quantity: 1 }),
      ]),
    );
    const detail = await ctx
      .http()
      .get(`${salon.base}/appointments/${res.body.appointment.id}`)
      .set(salon.owner.auth)
      .expect(200);
    shape('AppointmentDetail', detail.body);
    expect(detail.body.reservedProducts).toHaveLength(2);
  });

  it('books anyway when a product is out of stock, and says how many were left', async () => {
    const wax = await product(salon, {
      name: 'Wosk',
      priceGrosze: 4500,
      stockQuantity: 1,
      inSalonShop: true,
    });
    const sold = await product(salon, {
      name: 'Glinka',
      priceGrosze: 4000,
      stockQuantity: 0,
      inSalonShop: true,
    });
    const res = await book(10, {
      products: [
        { productId: wax, quantity: 2 },
        { productId: sold, quantity: 1 },
      ],
    });
    shape('BookingConfirmed', res.body);
    expect(res.body.appointment.status).toBe('confirmed');
    expect(res.body.products).toEqual([
      { productId: wax, quantity: 2, status: 'out_of_stock', left: 1 },
      { productId: sold, quantity: 1, status: 'out_of_stock', left: 0 },
    ]);
    expect(await reservations(res.body.appointment.id)).toEqual([]);
    // Nothing to put aside: no line for the salon.
    expect(await salonEmail()).not.toContain('Klient chce kupić');

    // A piece held by one client is not free for the next one.
    const first = await book(11, { products: [{ productId: wax, quantity: 1 }] });
    expect(first.body.products[0].status).toBe('reserved');
    const second = await book(12, { products: [{ productId: wax, quantity: 1 }] });
    expect(second.body.products).toEqual([
      { productId: wax, quantity: 1, status: 'out_of_stock', left: 0 },
    ]);
  });

  it('never puts aside a product of another salon, a hidden one or one no longer sold', async () => {
    const elsewhere = await product(other, {
      name: 'Pomada innego salonu',
      priceGrosze: 5000,
      inSalonShop: true,
    });
    const hidden = await product(salon, { name: 'Magazyn', priceGrosze: 1000 });
    const retired = await product(salon, {
      name: 'Stara pomada',
      priceGrosze: 1000,
      inSalonShop: true,
    });
    await ctx
      .http()
      .patch(`${salon.base}/products/${retired}`)
      .set(salon.owner.auth)
      .send({ active: false })
      .expect(200);
    const unknown = '00000000-0000-7000-8000-000000000000';
    const res = await book(10, {
      products: [
        { productId: elsewhere, quantity: 1 },
        { productId: hidden, quantity: 1 },
        { productId: retired, quantity: 1 },
        { productId: unknown, quantity: 1 },
      ],
    });
    expect(res.body.appointment.status).toBe('confirmed');
    expect(res.body.products.map((p: { status: string }) => p.status)).toEqual([
      'not_available',
      'not_available',
      'not_available',
      'not_available',
    ]);
    expect(await ctx.prisma.productReservation.count()).toBe(0);
  });

  it('without products the booking is as before', async () => {
    await product(salon, { name: 'Pomada X', priceGrosze: 5900, inSalonShop: true });
    const res = await book(10, {});
    shape('BookingConfirmed', res.body);
    expect(res.body).not.toHaveProperty('products');
    expect(Object.keys(res.body).sort()).toEqual([
      'accountCreated',
      'appointment',
      'manageToken',
      'signedIn',
    ]);
    expect(await ctx.prisma.productReservation.count()).toBe(0);
    expect(await salonEmail()).not.toContain('Klient chce kupić');
    const feed = await ctx.http().get('/v1/me/notifications').set(salon.owner.auth).expect(200);
    expect(feed.body[0].data).not.toHaveProperty('products');
    const calendar = await ctx
      .http()
      .get(`${salon.base}/appointments`)
      .query({ from: day, to: day })
      .set(salon.owner.auth)
      .expect(200);
    expect(calendar.body[0].reservedProducts).toEqual([]);
    // An empty list is accepted and answered with an empty list.
    const empty = await book(11, { products: [] });
    expect(empty.body.products).toEqual([]);
  });

  it('refuses a list with the same product twice, too many products or pieces', async () => {
    const pomade = await product(salon, { name: 'Pomada X', priceGrosze: 5900, inSalonShop: true });
    const h = await hold(10);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/code`)
      .send({ holdToken: h.holdToken, ...CLIENT })
      .expect(202);
    const confirm = (products: unknown) =>
      ctx
        .http()
        .post(`/v1/public/holds/${h.holdId}/confirm`)
        .send({ holdToken: h.holdToken, code: lastCode(ANNA), products });
    expectError(
      (
        await confirm([
          { productId: pomade, quantity: 1 },
          { productId: pomade, quantity: 1 },
        ]).expect(400)
      ).body,
      'VALIDATION_ERROR',
    );
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      productId: `00000000-0000-7000-8000-0000000000${String(i).padStart(2, '0')}`,
      quantity: 1,
    }));
    await confirm(eleven).expect(400);
    await confirm([{ productId: pomade, quantity: 11 }]).expect(400);
    await confirm([{ productId: pomade, quantity: 0 }]).expect(400);
    // The hold is still there: the valid request books it.
    const ok = await confirm([{ productId: pomade, quantity: 1 }]).expect(200);
    expect(ok.body.products[0].status).toBe('reserved');
  });

  it('a signed-in client (the client app) chooses products the same way', async () => {
    const pomade = await product(salon, {
      name: 'Pomada X',
      priceGrosze: 5900,
      stockQuantity: 1,
      inSalonShop: true,
    });
    const elsewhere = await product(other, { name: 'Obca', priceGrosze: 100, inSalonShop: true });
    await ctx.http().post('/v1/client/auth/code').send({ email: ANNA, locale: 'pl' }).expect(202);
    const signedIn = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: ANNA, code: lastCode(ANNA), clientType: 'mobile' })
      .expect(200);
    const auth = { Authorization: `Bearer ${signedIn.body.token}` };
    const details = { name: 'Anna Kowalska', phone: '+48600100200', acceptTerms: true };

    const h = await hold(10);
    const res = await ctx
      .http()
      .post(`/v1/client/holds/${h.holdId}/confirm`)
      .set(auth)
      .send({
        holdToken: h.holdToken,
        ...details,
        products: [
          { productId: pomade, quantity: 1 },
          { productId: elsewhere, quantity: 1 },
        ],
      })
      .expect(200);
    shape('BookingConfirmed', res.body);
    expect(res.body.products).toEqual([
      expect.objectContaining({ productId: pomade, status: 'reserved', name: 'Pomada X' }),
      { productId: elsewhere, quantity: 1, status: 'not_available' },
    ]);
    expect(await salonEmail()).toContain('Klient chce kupić: Pomada X ×1 — odłóż dla niego.');

    // The last piece is taken: the next booking still succeeds, without it.
    const next = await hold(12);
    const later = await ctx
      .http()
      .post(`/v1/client/holds/${next.holdId}/confirm`)
      .set(auth)
      .send({ holdToken: next.holdToken, ...details, products: [{ productId: pomade }] })
      .expect(200);
    expect(later.body.appointment.status).toBe('confirmed');
    expect(later.body.products).toEqual([
      { productId: pomade, quantity: 1, status: 'out_of_stock', left: 0 },
    ]);

    // Without products: the response is as before.
    const plain = await hold(14);
    const before = await ctx
      .http()
      .post(`/v1/client/holds/${plain.holdId}/confirm`)
      .set(auth)
      .send({ holdToken: plain.holdToken, ...details })
      .expect(200);
    expect(before.body).not.toHaveProperty('products');
  });
});

describe('Service promo codes at confirmation', () => {
  const terms = {
    code: 'zi ma20',
    percent: 20,
    amountGrosze: null,
    serviceIds: [] as string[],
    validUntil: null,
  };
  const save = (data: object = {}) =>
    ctx
      .http()
      .post(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .send({ ...terms, ...data });
  const read = () =>
    ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .expect(200);
  const preview = (h: { holdId: string; holdToken: string }, code = 'ZIMA20') =>
    ctx
      .http()
      .post('/v1/public/holds/' + h.holdId + '/promo-code')
      .send({ holdToken: h.holdToken, code });

  it('normalizes salon codes, validates terms and services, isolates salons and orders ended codes last', async () => {
    await save({ code: 'AB 1' }).expect(400);
    await save({ code: '123456789012345678901' }).expect(400);
    await save({ code: 'NO-1' }).expect(400);
    await save({ amountGrosze: 100 }).expect(400);
    await save({ percent: 101 }).expect(400);
    await save({ percent: 0 }).expect(400);
    await save({ serviceIds: [other.serviceId] }).expect(400);
    await save().expect(201);
    expectError((await save({ code: ' ZIMA 20 ' }).expect(409)).body, 'PROMO_DUPLICATE');
    await ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(other.owner.auth)
      .expect(404);
    await ctx
      .http()
      .post(other.base + '/promo-codes')
      .set(other.owner.auth)
      .send({ ...terms, code: 'OTHER' })
      .expect(201);
    await save({ code: 'OLD1', validUntil: '2020-02-01' }).expect(201);
    expect((await read()).body.map((p: { code: string }) => p.code)).toEqual(['ZIMA20', 'OLD1']);
    const h = await hold(10);
    expectError((await preview(h, 'OTHER').expect(409)).body, 'PROMO_NOT_FOUND');
    expectError((await preview(h, 'old1').expect(409)).body, 'PROMO_EXPIRED');
    const service = await ctx
      .http()
      .post(salon.base + '/services')
      .set(salon.owner.auth)
      .send({ name: 'Broda', durationMinutes: 20, priceGrosze: 4000 })
      .expect(201);
    await save({ code: 'BRODA', serviceIds: [service.body.id] }).expect(201);
    expectError((await preview(h, 'BRODA').expect(409)).body, 'PROMO_NOT_FOR_SERVICE');
  });

  it('quotes without consuming, saves the service discount once and never discounts products', async () => {
    const productId = await product(salon, {
      name: 'Pomada',
      priceGrosze: 5900,
      inSalonShop: true,
    });
    const p = (await save({ serviceIds: [salon.serviceId] }).expect(201)).body[0];
    const quote = (await preview(await hold(10)).expect(200)).body;
    expect(quote).toEqual({
      code: 'ZIMA20',
      currency: 'PLN',
      percent: 20,
      priceGrosze: 8000,
      discountGrosze: 1600,
      totalGrosze: 6400,
    });
    expect((await read()).body[0].uses).toBe(0);
    const res = await book(11, {
      products: [{ productId, quantity: 2 }],
      promoCode: { code: 'zIm a20', expectedTotalGrosze: 6400 },
    });
    expect(res.body.products[0]).toMatchObject({
      unitPriceGrosze: 5900,
      quantity: 2,
      status: 'reserved',
    });
    const kept = { code: 'ZIMA20', currency: 'PLN', percent: 20, discountGrosze: 1600 };
    expect(res.body.appointment).toMatchObject({ promoCode: kept, discountGrosze: 1600 });
    const path = salon.base + '/promo-codes/' + p.id;
    await ctx
      .http()
      .put(path)
      .set(salon.owner.auth)
      .send({ ...terms, version: 1, code: 'SNOW', percent: 50 })
      .expect(200);
    await ctx
      .http()
      .put(path + '/stop')
      .set(salon.owner.auth)
      .send({ version: 2 })
      .expect(200);
    const visit = (
      await ctx
        .http()
        .get(salon.base + '/appointments/' + res.body.appointment.id)
        .set(salon.owner.auth)
        .expect(200)
    ).body;
    expect(visit).toMatchObject({
      priceGrosze: 8000,
      discountGrosze: 1600,
      promoCode: kept,
    });
    const byToken = async () =>
      (
        await ctx
          .http()
          .get('/v1/public/appointments/' + res.body.manageToken)
          .expect(200)
      ).body;
    expect(await byToken()).toMatchObject({ promoCode: kept, discountGrosze: 1600 });
    // A visit saved before the percentage was kept: not known, never the code's present one.
    await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { promoPercent: null } });
    expect((await byToken()).promoCode).toEqual({ ...kept, percent: null });
    expect((await read()).body[0]).toMatchObject({ uses: 1, status: 'stopped' });
    expectError((await book(12, { promoCode: { code: 'SNOW' } }, 409)).body, 'PROMO_EXPIRED');
  });

  it('compares a fixed amount against happy hours at full price, caps it, and rolls back stale confirmations', async () => {
    await ctx
      .http()
      .put(salon.base + '/happy-hours')
      .set(salon.owner.auth)
      .send({
        rules: [
          { weekdays: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '16:00', discountPercent: 25 },
        ],
      })
      .expect(200);
    await save().expect(201);
    await save({ code: 'CASH', percent: null, amountGrosze: 3000 }).expect(201);
    await save({ code: 'FREE', percent: null, amountGrosze: 99999 }).expect(201);
    const h = await hold(10);
    expectError((await preview(h).expect(409)).body, 'PROMO_BETTER_DISCOUNT');
    expect((await preview(h, 'CASH').expect(200)).body).toMatchObject({
      totalGrosze: 5000,
      percent: null,
    });
    expect((await preview(h, 'FREE').expect(200)).body).toMatchObject({
      discountGrosze: 8000,
      percent: null,
    });
    expectError(
      (await book(11, { promoCode: { code: 'CASH', expectedTotalGrosze: 4000 } }, 409)).body,
      'PROMO_PRICE_CHANGED',
    );
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(0);
    const res = await book(12, { promoCode: { code: 'CASH', expectedTotalGrosze: 5000 } });
    expect(res.body.appointment.promoCode).toMatchObject({ discountGrosze: 3000, percent: null });
    expect(
      await ctx.prisma.appointment.findUnique({ where: { id: res.body.appointment.id } }),
    ).toMatchObject({ priceGrosze: 8000, discountGrosze: 3000, happyHourPercent: null });
  });

  it('admits only one of two simultaneous bookings, returns the right on cancellation but not a no-show', async () => {
    await save().expect(201);
    await ctx.http().post('/v1/client/auth/code').send({ email: ANNA, locale: 'pl' }).expect(202);
    const login = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: ANNA, code: lastCode(ANNA), clientType: 'mobile' })
      .expect(200);
    const auth = { Authorization: 'Bearer ' + login.body.token };
    const confirm = (h: Awaited<ReturnType<typeof hold>>) =>
      ctx
        .http()
        .post('/v1/client/holds/' + h.holdId + '/confirm')
        .set(auth)
        .send({ ...CLIENT, holdToken: h.holdToken, promoCode: { code: 'ZIMA20' } });
    const holds = [await hold(10), await hold(11)];
    const results = await Promise.all(holds.map(confirm));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'PROMO_USED');
    const id = results.find((r) => r.status === 200)!.body.appointment.id;
    const url = '/v1/client/appointments/' + id;
    const retry = await ctx
      .http()
      .put(url + '/promo-code')
      .set(auth)
      .send({ code: 'zi ma 20' })
      .expect(200);
    expect(retry.body.discountGrosze).toBe(1600);
    expect((await read()).body[0].uses).toBe(1);
    await ctx
      .http()
      .post(url + '/cancel')
      .set(auth)
      .send({})
      .expect(200);
    expect((await read()).body[0].uses).toBe(0);
    const next = await confirm(await hold(12)).expect(200);
    const endAt = new Date(Date.now() - 60000);
    const missed = await ctx.prisma.appointment.update({
      where: { id: next.body.appointment.id },
      data: { startAt: new Date(endAt.getTime() - 30 * 60000), endAt, blockedUntil: endAt },
    });
    await ctx
      .http()
      .post(salon.base + '/appointments/' + missed.id + '/status')
      .set(salon.owner.auth)
      .send({ status: 'no_show', version: missed.version })
      .expect(200);
    expectError((await confirm(await hold(13)).expect(409)).body, 'PROMO_USED');
    expect((await read()).body[0].uses).toBe(1);
  });

  // 09:00–12:00 is happy hours, the rest of the day is not.
  const happy = (discountPercent: number) =>
    ctx
      .http()
      .put(salon.base + '/happy-hours')
      .set(salon.owner.auth)
      .send({
        rules: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '12:00', discountPercent }],
      })
      .expect(200);
  const row = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
  const moveBy = {
    client: (booked: { appointment: { id: string }; manageToken: string }, hour: number) =>
      ctx
        .http()
        .post('/v1/public/appointments/' + booked.manageToken + '/reschedule')
        .send({ start: at(hour) }),
    salon: async (booked: { appointment: { id: string } }, hour: number) =>
      ctx
        .http()
        .post(salon.base + '/appointments/' + booked.appointment.id + '/reschedule')
        .set(salon.owner.auth)
        .send({ start: at(hour), version: (await row(booked.appointment.id)).version }),
  };
  const priceOf = (visit: Awaited<ReturnType<typeof row>>) =>
    visit.priceGrosze - visit.discountGrosze;

  describe.each(['client', 'salon'] as const)('a move by the %s', (who) => {
    it('keeps the discount saved at booking when the code was edited, stopped or expired', async () => {
      const code = (await save({ validUntil: '2099-12-31' }).expect(201)).body[0];
      const booked = (await book(10, { promoCode: { code: 'ZIMA20' } })).body;
      const id = booked.appointment.id;
      const path = salon.base + '/promo-codes/' + code.id;
      const expectKept = async (hour: number) => {
        const res = await moveBy[who](booked, hour);
        expect(res.status).toBe(200);
        expect(res.body.promoCode).toMatchObject({
          code: 'ZIMA20',
          discountGrosze: 1600,
          percent: 20,
        });
        expect(await row(id)).toMatchObject({
          startAt: new Date(at(hour)),
          priceGrosze: 8000,
          discountGrosze: 1600,
          promoCodeId: code.id,
        });
      };
      await expectKept(11);
      // Another name, a bigger discount and other services: only for new visits.
      const service = await ctx
        .http()
        .post(salon.base + '/services')
        .set(salon.owner.auth)
        .send({ name: 'Broda', durationMinutes: 20, priceGrosze: 4000 })
        .expect(201);
      await ctx
        .http()
        .put(path)
        .set(salon.owner.auth)
        .send({ ...terms, version: 1, code: 'SNOW', percent: 50, serviceIds: [service.body.id] })
        .expect(200);
      await expectKept(12);
      await ctx.prisma.promoCode.update({
        where: { id: code.id },
        data: { validUntil: new Date('2020-01-01') },
      });
      await expectKept(13);
      await ctx
        .http()
        .put(path + '/stop')
        .set(salon.owner.auth)
        .send({ version: 2 })
        .expect(200);
      await expectKept(14);
      expect((await read()).body[0].uses).toBe(1);
    });

    it('takes better happy hours instead of the code and gives the right to the code back', async () => {
      const code = (await save().expect(201)).body[0];
      const booked = (await book(14, { promoCode: { code: 'ZIMA20' } })).body;
      await happy(25);
      await ctx.prisma.promoCode.update({
        where: { id: code.id },
        data: { stoppedAt: new Date() },
      });
      const res = await moveBy[who](booked, 10);
      expect(res.status).toBe(200);
      expect(res.body.promoCode).toBeUndefined();
      expect(who === 'client' ? res.body.service.priceGrosze : res.body.priceGrosze).toBe(6000);
      expect(await row(booked.appointment.id)).toMatchObject({
        priceGrosze: 6000,
        listPriceGrosze: 8000,
        happyHourPercent: 25,
        discountGrosze: 0,
        promoCodeId: null,
        promoPercent: null,
      });
      expect((await read()).body[0].uses).toBe(0);
      await ctx.prisma.promoCode.update({ where: { id: code.id }, data: { stoppedAt: null } });
      await book(16, { promoCode: { code: 'ZIMA20' } });
    });

    it('keeps a code that is worth more than happy hours when moved into and out of them', async () => {
      await happy(10);
      await save().expect(201);
      const booked = (await book(14, { promoCode: { code: 'ZIMA20' } })).body;
      for (const hour of [10, 15]) {
        const res = await moveBy[who](booked, hour);
        expect(res.status).toBe(200);
        expect(res.body.promoCode.discountGrosze).toBe(1600);
        expect(await row(booked.appointment.id)).toMatchObject({
          priceGrosze: 8000,
          discountGrosze: 1600,
          happyHourPercent: null,
          // What comes back if a better coupon replaces the code and is then removed.
          replacedHappyHourPercent: hour === 10 ? 10 : null,
        });
      }
      expect((await read()).body[0].uses).toBe(1);
    });
  });

  it('keeps editing a code whose service was deleted, and never opens it to all services', async () => {
    const service = await ctx
      .http()
      .post(salon.base + '/services')
      .set(salon.owner.auth)
      .send({ name: 'Broda', durationMinutes: 20, priceGrosze: 4000 })
      .expect(201);
    const gone = service.body.id as string;
    const code = (await save({ serviceIds: [gone] }).expect(201)).body[0];
    await ctx
      .http()
      .delete(salon.base + '/services/' + gone)
      .set(salon.owner.auth)
      .expect(204);
    const edit = (version: number, data: object) =>
      ctx
        .http()
        .put(salon.base + '/promo-codes/' + code.id)
        .set(salon.owner.auth)
        .send({ ...terms, version, ...data });
    const edited = await edit(1, { percent: 30, serviceIds: [gone] }).expect(200);
    expect(edited.body[0]).toMatchObject({ percent: 30, serviceIds: [gone] });
    expectError((await preview(await hold(10)).expect(409)).body, 'PROMO_NOT_FOR_SERVICE');
    const wider = await edit(2, { serviceIds: [gone, salon.serviceId] }).expect(200);
    expect(wider.body[0].serviceIds).toEqual([gone, salon.serviceId]);
    // Only what the code already had: not another salon's service, not in a new code.
    await edit(3, { serviceIds: [gone, other.serviceId] }).expect(400);
    await save({ code: 'NEW1', serviceIds: [gone] }).expect(400);
  });

  it('shows the price after the code in the emails', async () => {
    await save().expect(201);
    const booked = (await book(10, { promoCode: { code: 'ZIMA20' } })).body;
    await ctx.app.get(OutboxService).drain();
    const price = (to: string) => ctx.mail.lastTo(to)?.text.match(/^Cena: (.+)$/m)?.[1];
    expect(price(ANNA)).toMatch(/^64,00/);
    expect(price('owner@example.com')).toMatch(/^64,00/);
    await moveBy.client(booked, 12).expect(200);
    await ctx.app.get(OutboxService).drain();
    expect(price(ANNA)).toMatch(/^64,00/);
    expect(priceOf(await row(booked.appointment.id))).toBe(6400);
  });

  it('limits guessing even when the code changes', async () => {
    const h = await hold(10);
    for (let i = 0; i < 30; i++) await preview(h, 'TEST' + i).expect(409);
    await preview(h, 'ABC123').expect(429);
  });
});
