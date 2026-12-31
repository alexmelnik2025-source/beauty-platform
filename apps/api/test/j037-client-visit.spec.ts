import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { at, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, expectError, resetState, signUp, type TestContext } from './helpers';
import { clientLogin, openSalon, type Auth } from './market-fixture';
import { sampleImage } from './profile-image';

const list = '/v1/client/appointments';
const privateNote = 'Staff only J037';
let ctx: TestContext;
let salon: Salon;
let auth: Auth;
let id: string;
let visit: string;
let customerId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

async function hold(slug: string, staffId: string, serviceId: string, hour: number) {
  const { body } = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ staffId, serviceId, start: at(dayAhead(4), hour) })
    .expect(201);
  return body as { holdId: string; holdToken: string };
}

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  auth = await clientLogin(ctx, CLIENT.email);
  const { holdId, holdToken } = await hold(salon.slug, salon.staffId, salon.serviceId, 10);
  id = holdId;
  visit = list + '/' + id;
  await ctx
    .http()
    .post(`/v1/client/holds/${id}/confirm`)
    .set(auth)
    .send({ ...CLIENT, holdToken })
    .expect(200);
  const row = await ctx.prisma.appointment.update({ where: { id }, data: { note: privateNote } });
  customerId = row.customerId!;
});

function checkPrivacy(text: string) {
  for (const value of [
    privateNote,
    CLIENT.email,
    CLIENT.phone,
    CLIENT.phone.replaceAll(' ', ''),
    CLIENT.name,
    customerId,
  ]) {
    expect(text).not.toContain(value);
  }
}

async function check(request: Test, schema: string, expected: object) {
  const { body, text } = await request.set(auth).expect(200);
  const result = registeredResponseSchema(schema).safeParse(body);
  expect(result.error?.issues ?? [], schema).toEqual([]);
  checkPrivacy(text);
  expect(body).toMatchObject(expected);
}

const appointment = (request: Test, expected: object) =>
  check(request, 'ClientAppointment', { id, ...expected });

it('keeps visit fields through changes, empty wishes, cancellation and history', async () => {
  const wishes = { mood: null, drink: null, note: null };
  await check(ctx.http().get(list), 'ClientAppointmentList', {
    items: [{ id, wishes, coupons: [] }],
  });
  await appointment(ctx.http().get(visit), {
    wishes,
    availableBonusGrosze: 0,
    bookAgain: { slug: salon.slug },
  });
  await check(ctx.http().post(visit + '/calendar-link'), 'CalendarLink', {
    url: expect.stringMatching(/\/calendar\.ics$/),
  });
  const answers = { mood: 'quiet', note: 'Short' };
  await appointment(
    ctx
      .http()
      .put(visit + '/wishes')
      .send(answers),
    { wishes: answers },
  );
  await appointment(
    ctx
      .http()
      .put(visit + '/wishes')
      .send({}),
    { wishes: answers },
  );
  const start = at(dayAhead(5), 11);
  await appointment(
    ctx
      .http()
      .post(visit + '/reschedule')
      .send({ start }),
    { start, wishes: answers },
  );
  await appointment(
    ctx
      .http()
      .put(visit + '/wishes')
      .send(wishes),
    { wishes },
  );
  await appointment(
    ctx
      .http()
      .post(visit + '/cancel')
      .send({}),
    { status: 'cancelled', canChange: false },
  );
  await check(ctx.http().get(list), 'ClientAppointmentList', { items: [] });
  await check(ctx.http().get(list).query({ scope: 'past' }), 'ClientAppointmentList', {
    items: [{ id, status: 'cancelled' }],
  });
  await ctx.prisma.service.update({ where: { id: salon.serviceId }, data: { active: false } });
  await appointment(ctx.http().get(visit), { bookAgain: null });
  const invalid = await ctx.http().get(list).set(auth).query({ scope: 'unknown' }).expect(400);
  expectError(invalid.body, 'VALIDATION_ERROR');
});

async function addPhoto() {
  const data = await sampleImage('png');
  return ctx.prisma.visitPhoto.create({
    data: {
      appointmentId: id,
      locationId: salon.locationId,
      data,
      sizeBytes: data.length,
      contentType: 'image/png',
    },
  });
}

it('returns only photo metadata and an empty response after deletion', async () => {
  const photo = await addPhoto();
  const path = visit + '/photos';
  await check(ctx.http().get(path), 'VisitPhotoList', {
    items: [{ id: photo.id, sizeBytes: photo.sizeBytes }],
  });
  const removed = await ctx
    .http()
    .delete(path + '/' + photo.id)
    .set(auth)
    .expect(204);
  expect(removed.text).toBe('');
  await check(ctx.http().get(path), 'VisitPhotoList', { items: [] });
  const missing = await ctx
    .http()
    .delete(path + '/' + photo.id)
    .set(auth)
    .expect(404);
  expectError(missing.body, 'NOT_FOUND');
});

async function addAccount() {
  const program = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: salon.orgId, enabled: true },
  });
  return ctx.prisma.loyaltyAccount.create({
    data: {
      customerId,
      programId: program.id,
      balance: 5000,
      transactions: {
        create: { type: 'adjust', points: 5000, balanceAfter: 5000, dedupeKey: 'seed' },
      },
    },
  });
}

it('quotes a hold with and without bonuses, reserves, releases and applies a promo', async () => {
  const { holdId, holdToken } = await hold(salon.slug, salon.staffId, salon.serviceId, 12);
  const path = `/v1/client/holds/${holdId}/bonus`;
  const quote = () => ctx.http().post(path).send({ holdToken });
  await check(quote(), 'VisitBonus', { availableGrosze: 0 });
  await addAccount();
  await check(quote(), 'VisitBonus', { availableGrosze: 2400 });
  const missing = await ctx
    .http()
    .post(path)
    .set(auth)
    .send({ holdToken: holdToken + 'x' })
    .expect(404);
  expectError(missing.body, 'NOT_FOUND');
  for (const amountGrosze of [1200, 0]) {
    await appointment(
      ctx
        .http()
        .put(visit + '/bonus')
        .send({ amountGrosze }),
      { reservedBonusGrosze: amountGrosze },
    );
  }
  const code = 'WINTER';
  await ctx.prisma.promoCode.create({
    data: { locationId: salon.locationId, code, percent: 25, serviceIds: [] },
  });
  await appointment(
    ctx
      .http()
      .put(visit + '/promo-code')
      .send({ code }),
    { promoCode: { code, percent: 25 }, discountGrosze: 2000 },
  );
});

async function addCoupon() {
  const account = await addAccount();
  return ctx.prisma.loyaltyCoupon.create({
    data: {
      accountId: account.id,
      name: 'Quarter',
      code: 'J037TEST',
      cost: 0,
      kind: 'discount_percent',
      discountPercent: 25,
    },
  });
}

it('returns empty, available and applied coupons and restores the visit price', async () => {
  const path = visit + '/coupons';
  await check(ctx.http().get(path), 'VisitCoupons', { tier: null, applied: [], available: [] });
  const { id: couponId } = await addCoupon();
  const coupon = { id: couponId, discountGrosze: 2000 };
  await check(ctx.http().get(path), 'VisitCoupons', {
    available: [{ ...coupon, expiresAt: null, problem: null }],
  });
  await appointment(ctx.http().post(path).send({ couponId }), {
    coupons: [coupon],
    discountGrosze: 2000,
  });
  await check(ctx.http().get(path), 'VisitCoupons', { available: [], applied: [coupon] });
  await appointment(ctx.http().post(path + '/' + couponId + '/remove'), {
    coupons: [],
    discountGrosze: 0,
  });
});

it('hides another salon’s visit and leaves its data unchanged on every denied action', async () => {
  const other = await openSalon(ctx, await signUp(ctx, 'second@example.com'), 'Second');
  const service = await ctx.prisma.service.findFirstOrThrow({
    where: { locationId: other.locationId },
  });
  const { holdId, holdToken } = await hold(other.slug, other.staffId, service.id, 11);
  const email = 'bob@example.com';
  const bob = await clientLogin(ctx, email);
  await ctx
    .http()
    .post(`/v1/client/holds/${holdId}/confirm`)
    .set(bob)
    .send({ ...CLIENT, name: 'Bob', email, phone: '+48600111222', holdToken })
    .expect(200);
  const mine = await ctx.http().get(list).set(bob).expect(200);
  expect(mine.body.items).toMatchObject([{ id: holdId }]);
  checkPrivacy(mine.text);
  const photo = await addPhoto();
  const coupon = await addCoupon();
  const snapshot = async () => ({
    visit: await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } }),
    photo: await ctx.prisma.visitPhoto.findUnique({ where: { id: photo.id } }),
    coupon: await ctx.prisma.loyaltyCoupon.findUnique({ where: { id: coupon.id } }),
    links: await ctx.prisma.appointmentAccessToken.count({ where: { appointmentId: id } }),
  });
  const before = await snapshot();
  for (const request of [
    () => ctx.http().get(visit),
    () => ctx.http().post(visit + '/calendar-link'),
    () =>
      ctx
        .http()
        .post(visit + '/cancel')
        .send({}),
    () =>
      ctx
        .http()
        .post(visit + '/reschedule')
        .send({ start: at(dayAhead(6), 12) }),
    () =>
      ctx
        .http()
        .put(visit + '/wishes')
        .send({ mood: 'chat' }),
    () => ctx.http().get(visit + '/photos'),
    () => ctx.http().delete(visit + '/photos/' + photo.id),
    () =>
      ctx
        .http()
        .put(visit + '/bonus')
        .send({ amountGrosze: 100 }),
    () =>
      ctx
        .http()
        .put(visit + '/promo-code')
        .send({ code: 'WINTER' }),
    () => ctx.http().get(visit + '/coupons'),
    () =>
      ctx
        .http()
        .post(visit + '/coupons')
        .send({ couponId: coupon.id }),
    () => ctx.http().post(visit + '/coupons/' + coupon.id + '/remove'),
  ]) {
    const denied = await request().set(bob).expect(404);
    expectError(denied.body, 'NOT_FOUND');
    checkPrivacy(denied.text);
  }
  expect(await snapshot()).toEqual(before);
});

it('keeps a fixed discount with a null percentage when moving to another specialist', async () => {
  const code = 'FIXED';
  await ctx.prisma.promoCode.create({
    data: { locationId: salon.locationId, code, amountGrosze: 500, serviceIds: [] },
  });
  const discount = { promoCode: { code, percent: null }, discountGrosze: 500 };
  await appointment(
    ctx
      .http()
      .put(visit + '/promo-code')
      .send({ code }),
    discount,
  );
  const staffId = salon.otherStaffId;
  const start = at(dayAhead(5), 14);
  await appointment(
    ctx
      .http()
      .post(visit + '/reschedule')
      .send({ start, staffId }),
    { ...discount, start, staff: { id: staffId } },
  );
  await appointment(
    ctx
      .http()
      .post(visit + '/cancel')
      .send({ reason: 'Unavailable' }),
    { status: 'cancelled' },
  );
  const late = await ctx
    .http()
    .put(visit + '/wishes')
    .set(auth)
    .send({ note: 'Too late' })
    .expect(409);
  expectError(late.body, 'TOO_LATE_TO_CHANGE');
});
