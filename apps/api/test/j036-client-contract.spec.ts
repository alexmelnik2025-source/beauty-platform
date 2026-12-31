import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { at, CLIENT, dayAhead, lastCode } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin, type Auth } from './market-fixture';

const base = '/v1/client';
const { email, name, phone } = CLIENT;
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
});

// The same strict schemas that generate the response components in openapi.json.
function shape(schema: string) {
  return ({ body }: Response) => {
    const result = registeredResponseSchema(schema).safeParse(body);
    expect(result.error?.issues ?? [], schema).toEqual([]);
  };
}

function error(code: string) {
  return ({ body }: Response) => expectError(body, code);
}

it.each(['web', 'mobile'])(
  'returns only the session data intended for %s and revokes it on logout',
  async (clientType) => {
    await ctx
      .http()
      .post(base + '/auth/code')
      .send({ email })
      .expect(202)
      .expect(shape('ClientCodeSent'));
    const code = lastCode(ctx, email);
    const verify = () =>
      ctx
        .http()
        .post(base + '/auth/verify')
        .send({ email, code, clientType });
    const signed = await verify().expect(200).expect(shape('ClientSignIn'));
    expect(signed.body.person).toMatchObject({ email, birthday: null });
    await verify().expect(400).expect(error('CODE_NOT_SENT'));
    let headers: Record<string, string>;
    if (clientType === 'web') {
      expect(signed.body).not.toHaveProperty('token');
      const cookie = signed.headers['set-cookie']?.[0];
      if (!cookie) throw new Error('Missing client cookie');
      expect(cookie).toContain('HttpOnly');
      headers = { Cookie: cookie.split(';')[0]! };
    } else {
      expect(signed.headers['set-cookie']).toBeUndefined();
      expect(signed.body.token).toEqual(expect.any(String));
      headers = { Authorization: 'Bearer ' + signed.body.token };
    }
    await ctx
      .http()
      .get(base + '/me')
      .set(headers)
      .expect(200, signed.body.person)
      .expect(shape('ClientPerson'));
    await ctx
      .http()
      .post(base + '/auth/logout')
      .set(headers)
      .expect(204, '');
    await ctx
      .http()
      .get(base + '/me')
      .set(headers)
      .expect(401)
      .expect(error('UNAUTHORIZED'));
  },
);

it('rejects invalid input and requires a client session for private data', async () => {
  await ctx
    .http()
    .post(base + '/auth/code')
    .send({ email: '' })
    .expect(400)
    .expect(error('VALIDATION_ERROR'));
  for (const path of [
    '/me',
    '/me/contact',
    '/me/summary',
    '/loyalty',
    '/export',
    '/appointments',
  ]) {
    await ctx
      .http()
      .get(base + path)
      .expect(401)
      .expect(error('UNAUTHORIZED'));
  }
  await ctx
    .http()
    .post(base + '/auth/logout')
    .expect(401)
    .expect(error('UNAUTHORIZED'));
  await ctx
    .http()
    .patch(base + '/me')
    .send({ birthday: null })
    .expect(401)
    .expect(error('UNAUTHORIZED'));
  const auth = await clientLogin(ctx, email);
  await ctx
    .http()
    .patch(base + '/me')
    .set(auth)
    .send({ birthday: '02-31' })
    .expect(400)
    .expect(error('VALIDATION_ERROR'));
  await ctx
    .http()
    .get(base + '/appointments?scope=invalid')
    .set(auth)
    .expect(400)
    .expect(error('VALIDATION_ERROR'));
});

function read(auth: Auth, path: string, schema: string) {
  return ctx
    .http()
    .get(base + path)
    .set(auth)
    .expect(200)
    .expect(shape(schema));
}

it('keeps required nulls and arrays for a new client and after clearing a birthday', async () => {
  const auth = await clientLogin(ctx, email);
  const patch = (birthday: string | null) =>
    ctx
      .http()
      .patch(base + '/me')
      .set(auth)
      .send({ birthday })
      .expect(200)
      .expect(shape('ClientPerson'));
  expect((await patch('02-29')).body.birthday).toBe('02-29');
  expect((await read(auth, '/me', 'ClientPerson')).body.birthday).toBe('02-29');
  expect((await patch(null)).body.birthday).toBeNull();
  expect((await read(auth, '/me/contact', 'ClientContact')).body).toEqual({
    email,
    name: null,
    phone: null,
  });
  expect((await read(auth, '/me/summary', 'ClientVisitSummary')).body).toEqual({
    completed: 0,
    salons: 0,
    spent: [],
    firstVisitAt: null,
  });
  expect((await read(auth, '/loyalty', 'ClientLoyalty')).body.items).toEqual([]);
  expect((await read(auth, '/appointments', 'ClientAppointmentList')).body.items).toEqual([]);
  expect((await read(auth, '/export', 'ClientDataExport')).body).toMatchObject({
    person: { email, birthday: null },
    salons: [],
    orders: [],
    vouchers: [],
    basket: [],
    favorites: [],
  });
});

async function salonWithHold(company: string) {
  const owner = await signUp(ctx, company.toLowerCase() + '@example.com');
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, company);
  const url = '/v1/organizations/' + orgId + '/locations/' + locationId;
  const service = await ctx
    .http()
    .post(url + '/services')
    .set(owner.auth)
    .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  const serviceId = service.body.id;
  const staff = await ctx
    .http()
    .post(url + '/staff')
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [serviceId] })
    .expect(201);
  const staffId = staff.body.id;
  await ctx
    .http()
    .put(url + '/staff/' + staffId + '/working-hours')
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const location = await ctx.http().get(url).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(url)
    .set(owner.auth)
    .send({ version: location.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  const { body } = await ctx
    .http()
    .post('/v1/public/locations/' + slug + '/holds')
    .send({ serviceId, staffId, start: at(dayAhead(3), 10) })
    .expect(201);
  return { url, owner, orgId, id: body.holdId as string, token: body.holdToken as string };
}

it('isolates holds across salons and returns both fixed and percentage quotes', async () => {
  const auth = await clientLogin(ctx, email);
  const first = await salonWithHold('First');
  const other = await salonWithHold('Other');
  const post = (path: string, data: object) =>
    ctx
      .http()
      .post(base + '/holds/' + other.id + path)
      .set(auth)
      .send(data);
  const before = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: other.id } });
  await post('/promo-code', { holdToken: first.token, code: 'SAVE' })
    .expect(404)
    .expect(error('NOT_FOUND'));
  await post('/confirm', { holdToken: first.token, name, phone, acceptTerms: true })
    .expect(404)
    .expect(error('NOT_FOUND'));
  expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: other.id } })).toEqual(
    before,
  );
  for (const [code, percent, amountGrosze, discountGrosze] of [
    ['SAVE', 20, null, 1600],
    ['FIXED', null, 1000, 1000],
  ] as const) {
    await ctx
      .http()
      .post(other.url + '/promo-codes')
      .set(other.owner.auth)
      .send({ code, percent, amountGrosze, serviceIds: [], validUntil: null })
      .expect(201);
    const quote = await post('/promo-code', { holdToken: other.token, code })
      .expect(200)
      .expect(shape('PromoQuote'));
    expect(quote.body).toMatchObject({
      code,
      percent,
      discountGrosze,
      totalGrosze: 8000 - discountGrosze,
    });
  }
  const confirmed = await post('/confirm', {
    holdToken: other.token,
    name,
    phone,
    acceptTerms: true,
    promoCode: { code: 'SAVE' },
  })
    .expect(200)
    .expect(shape('BookingConfirmed'));
  expect(confirmed.body.appointment).toMatchObject({
    id: other.id,
    promoCode: { code: 'SAVE' },
    discountGrosze: 1600,
  });
});

it('returns only the signed-in client’s visits, contacts, loyalty and export', async () => {
  const salon = await salonWithHold('First');
  const auth = await clientLogin(ctx, email);
  const stranger = await clientLogin(ctx, 'other@example.com');
  const confirmed = await ctx
    .http()
    .post(base + '/holds/' + salon.id + '/confirm')
    .set(auth)
    .send({ holdToken: salon.token, name, phone, acceptTerms: true })
    .expect(200)
    .expect(shape('BookingConfirmed'));
  expect(confirmed.body.appointment).not.toHaveProperty('promoCode');
  await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: salon.orgId, enabled: true, cashbackPercent: 5 },
  });
  expect((await read(auth, '/me/contact', 'ClientContact')).body).toEqual({
    email,
    name,
    phone: '+48600100200',
  });
  expect((await read(auth, '/loyalty', 'ClientLoyalty')).body.items).toMatchObject([
    { organization: { id: salon.orgId }, balance: 0 },
  ]);
  expect((await read(auth, '/appointments', 'ClientAppointmentList')).body.items).toMatchObject([
    { id: salon.id, salon: { phone: null } },
  ]);
  expect((await read(auth, '/export', 'ClientDataExport')).body.salons).toMatchObject([
    { company: 'First', client: { email, name } },
  ]);
  const startAt = new Date(at(dayAhead(-1), 10));
  const endAt = new Date(at(dayAhead(-1), 10, 30));
  await ctx.prisma.appointment.update({
    where: { id: salon.id },
    data: { status: 'completed', startAt, endAt, blockedUntil: endAt, paidAt: endAt },
  });
  const summary = await read(auth, '/me/summary', 'ClientVisitSummary');
  expect(summary.body).toMatchObject({
    completed: 1,
    salons: 1,
    firstVisitAt: startAt.toISOString(),
    spent: [{ currency: 'PLN', amountGrosze: 8000, visits: 1 }],
  });
  expect(
    (await read(auth, '/appointments?scope=past', 'ClientAppointmentList')).body.items,
  ).toMatchObject([{ id: salon.id }]);
  expect(
    (await read(stranger, '/appointments?scope=past', 'ClientAppointmentList')).body.items,
  ).toEqual([]);
  expect((await read(stranger, '/export', 'ClientDataExport')).body.salons).toEqual([]);
  expect((await read(stranger, '/loyalty', 'ClientLoyalty')).body.items).toEqual([]);
  expect((await read(stranger, '/me/contact', 'ClientContact')).body.name).toBeNull();
  expect((await read(stranger, '/me/summary', 'ClientVisitSummary')).body.completed).toBe(0);
});
