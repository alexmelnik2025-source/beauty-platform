import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  appointmentDetailSchema,
  appointmentListSchema,
  customerDetailSchema,
  customerListSchema,
  customerSegmentsSchema,
  customerTagsSchema,
  myClientListSchema,
  visitCouponsSchema,
} from '../src/booking/booking.responses';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let specialist: SignedInUser;
let org: string;
let location: string;
let customers: string;
let visits: string;
let serviceId: string;
let staffId: string;
let day: string;
const tz = 'Europe/Warsaw';
const at = (hour: number, date = day) =>
  new Date(zonedToInstant(date, hour * 60, tz)).toISOString();
const minimal = { name: 'Jan Nowak', phone: '+48600100200' };
const full = {
  ...minimal,
  email: 'jan@example.com',
  note: 'Private preferences',
  tags: ['VIP'],
  birthday: '04-05',
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  specialist = await signUp(ctx, 'staff@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  org = '/v1/organizations/' + orgId;
  location = org + '/locations/' + locationId;
  customers = org + '/customers';
  visits = location + '/appointments';
  day = addDays(localToday(Date.now(), tz), 2);
  serviceId = (
    await post(location + '/services', {
      name: 'Cut',
      durationMinutes: 30,
      priceGrosze: 8000,
    }).expect(201)
  ).body.id;
  staffId = (
    await post(location + '/staff', { displayName: 'Ola', serviceIds: [serviceId] }).expect(201)
  ).body.id;
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: specialist.userId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({
    where: { id: staffId },
    data: { userId: specialist.userId },
  });
});

const get = (url: string, user = owner) => ctx.http().get(url).set(user.auth);
const post = (url: string, data: object) => ctx.http().post(url).set(owner.auth).send(data);
const put = (url: string, data: object) => ctx.http().put(url).set(owner.auth).send(data);

// Parse the entire HTTP payload with the strict schemas used to generate OpenAPI.
async function check<T>(request: Test, schema: z.ZodType<T>, status = 200) {
  const { body } = await request.expect(status).expect('Content-Type', /json/);
  const parsed = schema.parse(body);
  checkPrivacy(schema, body);
  expect(body).toStrictEqual(parsed);
  return parsed;
}

function checkPrivacy(schema: z.ZodType, body: unknown) {
  if (schema === appointmentDetailSchema || schema === appointmentListSchema) {
    expect(JSON.stringify(body)).not.toContain(full.note);
  }
  if (schema === visitCouponsSchema) expectPrivate(body);
}

async function error(request: Test, status: number, code: string) {
  const { body } = await request.expect(status);
  expectError(body, code);
  expectPrivate(body);
}
function expectPrivate(body: unknown) {
  const text = JSON.stringify(body);
  for (const value of [full.email, full.phone, full.note]) expect(text).not.toContain(value);
}

const variants = [
  { kind: 'full', client: full, note: 'Window seat' },
  { kind: 'minimal', client: minimal, note: undefined },
];
const createClient = (client: object) => check(post(customers, client), customerDetailSchema, 201);
const book = (customerId: string, note?: string) =>
  check(
    post(visits, { staffId, serviceId, customerId, note, start: at(10), allowOutsideHours: true }),
    appointmentDetailSchema,
    201,
  );

it.each(variants)(
  'checks booking, approval, calendar, move and cancellation ($kind)',
  async ({ client, note }) => {
    const calendar = visits + '?from=' + day + '&to=' + day;
    expect(await check(get(calendar), appointmentListSchema)).toEqual([]);
    const customer = await createClient(client);
    const visit = await book(customer.id, note);
    const url = visits + '/' + visit.id;
    const expected = {
      id: visit.id,
      note: note ?? null,
      customer: { id: customer.id, phone: client.phone, email: customer.email },
    };
    expect(visit).toMatchObject(expected);
    expect(await check(get(url), appointmentDetailSchema)).toMatchObject(expected);
    expect(await check(get(calendar), appointmentListSchema)).toMatchObject([expected]);
    for (const result of [
      await check(get(calendar, specialist), appointmentListSchema),
      [await check(get(url, specialist), appointmentDetailSchema)],
    ]) {
      expect(result).toMatchObject([{ customer: { phone: null, email: null }, priceGrosze: null }]);
      expectPrivate(result);
    }
    await error(post(url + '/approve', { version: visit.version }), 409, 'NOT_AWAITING_APPROVAL');
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { source: 'online', approvalRequestedAt: new Date() },
    });
    const approved = await check(
      post(url + '/approve', { version: visit.version }),
      appointmentDetailSchema,
    );
    expect(approved.awaitingApproval).toBe(false);
    const moved = await check(
      post(url + '/reschedule', {
        version: approved.version,
        start: at(12),
        allowOutsideHours: true,
      }),
      appointmentDetailSchema,
    );
    expect(moved.start).toBe(at(12));
    const cancelled = await check(
      post(url + '/cancel', { version: moved.version, reason: 'Away' }),
      appointmentDetailSchema,
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'Away' });
  },
);

it.each(variants)(
  'checks completion, tips, notes, payment and refund ($kind)',
  async ({ client, note }) => {
    const customer = await createClient(client);
    const visit = await book(customer.id, note);
    const url = visits + '/' + visit.id;
    const { version } = visit;
    await error(post(url + '/status', { version, status: 'completed' }), 400, 'NOT_STARTED');
    await error(post(url + '/payment', { version, paid: true }), 409, 'NOT_COMPLETED');
    await error(put(url + '/tip', { version, tipGrosze: 100 }), 409, 'NOT_COMPLETED');
    await error(put(url + '/payment-note', { paymentNote: 'Cash' }), 409, 'NOT_COMPLETED');
    const past = addDays(localToday(Date.now(), tz), -1);
    const endAt = new Date(at(11, past));
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt: new Date(at(10, past)), endAt, blockedUntil: endAt },
    });
    const completed = await check(
      post(url + '/status', { version, status: 'completed' }),
      appointmentDetailSchema,
    );
    expect(completed.status).toBe('completed');
    expect(await check(get(customers + '/segments'), customerSegmentsSchema)).toMatchObject({
      newcomers: 1,
    });
    for (const paymentNote of ['Cash', null]) {
      expect(
        (await check(put(url + '/payment-note', { paymentNote }), appointmentDetailSchema))
          .paymentNote,
      ).toBe(paymentNote);
    }
    let current = completed;
    for (const tipGrosze of [500, 0]) {
      current = await check(
        put(url + '/tip', { version: current.version, tipGrosze }),
        appointmentDetailSchema,
      );
      expect(current.tipGrosze).toBe(tipGrosze);
    }
    const paid = await check(
      post(url + '/payment', { version: current.version, paid: true, method: 'cash' }),
      appointmentDetailSchema,
    );
    expect(paid).toMatchObject({ paidAt: expect.any(String), paymentMethod: 'cash' });
    const refund = await check(
      post(url + '/payment', { version: paid.version, paid: false }),
      appointmentDetailSchema,
    );
    expect(refund).toMatchObject({ paidAt: null, paymentMethod: null });
    const mine = await check(get(location + '/my-clients', specialist), myClientListSchema);
    expect(mine).toMatchObject({
      total: 1,
      items: [{ id: customer.id, name: client.name, visits: 1 }],
    });
    expectPrivate(mine);
    const card = await check(get(customers + '/' + customer.id, specialist), customerDetailSchema);
    expect(card).toMatchObject({
      phone: null,
      email: null,
      note: null,
      tags: null,
      birthday: null,
    });
    expectPrivate(card);
  },
);

it.each(variants)(
  'checks coupons and tier discounts before, during and after use ($kind)',
  async ({ client, note }) => {
    const customer = await createClient(client);
    const visit = await book(customer.id, note);
    const url = visits + '/' + visit.id;
    const coupons = url + '/coupons';
    const tier = url + '/tier-discount';
    expect(await check(get(coupons), visitCouponsSchema)).toEqual({
      tier: null,
      applied: [],
      available: [],
    });
    const loyalty = org + '/loyalty';
    const program = await get(loyalty + '/program').expect(200);
    await put(loyalty + '/program', {
      version: program.body.version,
      enabled: true,
      mode: 'points',
      stampsPerVisit: 1,
      pointsPerUnit: 10,
      spendUnitGrosze: 10000,
      minSpendGrosze: 0,
      pointsValidityDays: 365,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
    }).expect(200);
    const account = loyalty + '/accounts/' + customer.id;
    const reward = await post(loyalty + '/rewards', {
      name: 'Quarter',
      kind: 'discount_percent',
      discountPercent: 25,
      cost: 10,
    }).expect(201);
    await post(account + '/adjustments', { points: 10, reason: 'Test credit' }).expect(201);
    const couponId = (
      await post(account + '/redemptions', { rewardId: reward.body.id }).expect(201)
    ).body.id;
    const list = () => check(get(coupons), visitCouponsSchema);
    expect((await list()).available).toMatchObject([{ id: couponId }]);
    const used = await check(
      post(coupons, { version: visit.version, couponId }),
      appointmentDetailSchema,
    );
    expect(used.coupons).toMatchObject([{ id: couponId, discountGrosze: 2000 }]);
    expect((await list()).applied).toMatchObject([{ id: couponId }]);
    await error(post(coupons, { version: used.version, couponId }), 409, 'COUPON_NOT_ACTIVE');
    const remove = coupons + '/' + couponId + '/remove';
    await error(post(remove, { version: visit.version }), 409, 'VERSION_CONFLICT');
    const removed = await check(post(remove, { version: used.version }), appointmentDetailSchema);
    expect(removed.coupons).toEqual([]);
    await error(post(tier, { version: removed.version }), 409, 'TIER_NO_DISCOUNT');
    await put(loyalty + '/tiers', {
      basis: 'visits',
      periodDays: 365,
      tiers: [{ name: 'Silver', threshold: 0, discountPercent: 10 }],
    }).expect(200);
    const discounted = await check(
      post(tier, { version: removed.version }),
      appointmentDetailSchema,
    );
    expect(discounted.tierDiscount).toMatchObject({ name: 'Silver', discountGrosze: 800 });
    expect((await list()).tier).toMatchObject({ applied: true });
    const restored = await check(
      post(tier + '/remove', { version: discounted.version }),
      appointmentDetailSchema,
    );
    expect(restored).toMatchObject({ tierDiscount: null, discountGrosze: 0 });
    await error(post(tier + '/remove', { version: restored.version }), 404, 'NOT_FOUND');
  },
);

it('checks client lists, filters, cards and owner CSV with and without optional fields', async () => {
  expect(await check(get(customers), customerListSchema)).toEqual([]);
  expect(await check(get(customers + '/tags'), customerTagsSchema)).toEqual({ tags: [] });
  expect(await check(get(customers + '/segments'), customerSegmentsSchema)).toMatchObject({
    newcomers: 0,
    consented: 0,
  });
  expect(await check(get(location + '/my-clients', specialist), myClientListSchema)).toEqual({
    items: [],
    total: 0,
  });
  const csv = async () => {
    const res = await get(customers + '/export.csv?lang=en')
      .expect(200)
      .expect('Content-Type', /text\/csv/)
      .expect('Cache-Control', 'private, no-store');
    expect(res.text).toMatch(/^\uFEFF"Name";"Phone";"Email"/);
    for (const row of res.text.trimEnd().split('\r\n')) expect(row.split(';')).toHaveLength(18);
    return res.text.trimEnd().split('\r\n').slice(1);
  };
  expect(await csv()).toEqual([]);
  const card = await createClient(minimal);
  expect(card).toMatchObject({ email: null, note: null, tags: [], birthday: null, visits: [] });
  const url = customers + '/' + card.id;
  const patch = (data: object) => ctx.http().patch(url).set(owner.auth).send(data);
  const filled = await check(patch({ version: card.version, ...full }), customerDetailSchema);
  expect(filled).toMatchObject(full);
  expect(await check(get(url), customerDetailSchema)).toMatchObject(full);
  expect(await check(get(customers), customerListSchema)).toMatchObject([full]);
  expect(await check(get(customers + '/tags'), customerTagsSchema)).toEqual({
    tags: [{ tag: 'VIP', clients: 1 }],
  });
  expect(await csv()).toEqual([expect.stringContaining('"jan@example.com"')]);
  const cleared = await check(
    patch({ version: filled.version, email: null, note: null, tags: [], birthday: null }),
    customerDetailSchema,
  );
  expect(cleared).toMatchObject({ email: null, note: null, tags: [], birthday: null });
  expect(await csv()).toEqual([expect.stringContaining('"+48600100200";""')]);
  await error(patch({ version: card.version, name: 'Late' }), 409, 'VERSION_CONFLICT');
  await error(post(customers, minimal), 409, 'CUSTOMER_PHONE_EXISTS');
  await error(get(customers + '/export.csv', specialist), 403, 'FORBIDDEN');
  for (const path of ['', '/tags', '/segments'])
    await error(get(customers + path, specialist), 403, 'FORBIDDEN');
  await error(get(location + '/my-clients?limit=0', specialist), 400, 'VALIDATION_ERROR');
});

it('rejects invalid calendar and booking requests and foreign salon IDs without changes', async () => {
  const customer = await createClient(full);
  const visit = await book(customer.id);
  await error(get(visits), 400, 'VALIDATION_ERROR');
  await error(post(visits, {}), 400, 'VALIDATION_ERROR');
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const otherOrg = '/v1/organizations/' + other.orgId;
  const foreign = otherOrg + '/locations/' + other.locationId + '/appointments/' + visit.id;
  const foreignCard = otherOrg + '/customers/' + customer.id;
  await error(get(foreign), 404, 'NOT_FOUND');
  await error(get(foreign + '/coupons'), 404, 'NOT_FOUND');
  await error(
    post(foreign + '/cancel', { version: visit.version, reason: 'Wrong salon' }),
    404,
    'NOT_FOUND',
  );
  await error(
    post(foreign + '/reschedule', {
      version: visit.version,
      start: at(12),
      allowOutsideHours: true,
    }),
    404,
    'NOT_FOUND',
  );
  await error(get(foreignCard), 404, 'NOT_FOUND');
  await error(
    ctx
      .http()
      .patch(foreignCard)
      .set(owner.auth)
      .send({ version: customer.version, name: 'Wrong salon' }),
    404,
    'NOT_FOUND',
  );
  expect(await check(get(visits + '/' + visit.id), appointmentDetailSchema)).toEqual(visit);
  expect(await check(get(customers + '/' + customer.id), customerDetailSchema)).toMatchObject({
    ...full,
    version: customer.version,
  });
});
