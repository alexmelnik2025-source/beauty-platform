import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const ownerEmail = 'j035-owner@example.com';
const client = {
  name: 'Private Client',
  email: 'j035-client@example.com',
  phone: '+48600100201',
  acceptTerms: true,
};
const weekdays = [1, 2, 3, 4, 5, 6, 7];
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

function expectNoPrivateData(res: Response) {
  for (const value of [ownerEmail, client.name, client.email, client.phone.slice(3)])
    expect(res.text).not.toContain(value);
}

// Check the strict schemas used to generate OpenAPI, including nested objects.
async function response(request: Test, schema: string, status = 200) {
  const res = await request.expect(status);
  expectNoPrivateData(res);
  expect(registeredResponseSchema(schema).safeParse(res.body).error?.issues ?? [], schema).toEqual(
    [],
  );
  return res.body;
}

async function empty(request: Test) {
  const res = await request.expect(204);
  expect(res.text).toBe('');
}

it.each([false, true])(
  'checks all public booking responses with optional details = %s',
  async (details) => {
    const owner = await signUp(ctx, ownerEmail);
    const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'J035');
    const base = `/v1/organizations/${orgId}/locations/${locationId}`;
    const location = `/v1/public/locations/${slug}`;
    const http = ctx.http;
    const loc = await http().get(base).set(owner.auth).expect(200);
    const phone = details ? '+48500100200' : null;
    const brandColor = details ? '#A72B61' : null;
    await http()
      .patch(base)
      .set(owner.auth)
      .send({
        version: loc.body.version,
        onlineBookingEnabled: true,
        phone,
        brandColor,
        ...LEGAL_TEXTS,
      })
      .expect(200);
    expect(await response(http().get(location + '/legal'), 'PublicLegalTexts')).toMatchObject(
      LEGAL_TEXTS,
    );
    expect(await response(http().get(location), 'PublicLocation')).toMatchObject({
      services: [],
      staff: [],
      phone,
      brandColor,
    });
    expect(await response(http().get(location + '/free-today'), 'PublicFreeToday')).toMatchObject({
      staffIds: [],
    });

    const service = await http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201);
    const serviceId = service.body.id;
    const staff = await http()
      .post(base + '/staff')
      .set(owner.auth)
      .send({ displayName: 'Ola', serviceIds: [serviceId] })
      .expect(201);
    const staffId = staff.body.id;
    const day = addDays(localToday(Date.now(), tz), 3);
    const at = (hour: number) => new Date(zonedToInstant(day, hour * 60, tz)).toISOString();
    const availability = () =>
      response(
        http()
          .get(location + '/availability')
          .query({ serviceId, from: day, to: day }),
        'Availability',
      );
    expect((await availability()).slots).toEqual([]);
    await http()
      .put(base + '/staff/' + staffId + '/working-hours')
      .set(owner.auth)
      .send({
        days: weekdays.map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    if (details) {
      await http()
        .put(base + '/happy-hours')
        .set(owner.auth)
        .send({ rules: [{ weekdays, start: '09:00', end: '11:00', discountPercent: 20 }] })
        .expect(200);
    }
    expect(await response(http().get(location), 'PublicLocation')).toMatchObject({
      staff: [{ id: staffId, photoUrl: null }],
      services: [{ id: serviceId }],
    });
    expect((await availability()).slots.length).toBeGreaterThan(0);
    // Keep the HTTP request deterministic even when CI runs after closing time.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(zonedToInstant(day, 8 * 60, tz));
    try {
      expect(await response(http().get(location + '/free-today'), 'PublicFreeToday')).toMatchObject(
        { date: day, staffIds: [staffId] },
      );
    } finally {
      clock.mockRestore();
    }

    const promo = {
      code: 'START',
      percent: details ? 30 : null,
      amountGrosze: details ? null : 500,
      serviceIds: [],
      validUntil: null,
    };
    await http()
      .post(base + '/promo-codes')
      .set(owner.auth)
      .send(promo)
      .expect(201);
    const hold = () =>
      response(
        http()
          .post(location + '/holds')
          .send({ serviceId, start: at(10), ...(details ? { staffId } : {}) }),
        'Hold',
        201,
      );
    const first = await hold();
    await empty(
      http()
        .post('/v1/public/holds/' + first.holdId + '/release')
        .send({ holdToken: first.holdToken }),
    );
    const { holdId, holdToken, happyHourPercent } = await hold();
    expect(happyHourPercent).toBe(details ? 20 : null);
    const held = '/v1/public/holds/' + holdId;
    if (details) {
      // A promo cannot replace a better happy-hour discount.
      await http()
        .post(base + '/promo-codes')
        .set(owner.auth)
        .send({ ...promo, code: 'SMALL', percent: 10 })
        .expect(201);
      const conflict = await http()
        .post(held + '/promo-code')
        .send({ holdToken, code: 'SMALL' })
        .expect(409);
      expectError(conflict.body, 'PROMO_BETTER_DISCOUNT');
      expectNoPrivateData(conflict);
    }
    const quote = await response(
      http()
        .post(held + '/promo-code')
        .send({ holdToken, code: promo.code }),
      'PromoQuote',
    );
    expect(quote.percent).toBe(promo.percent);
    await response(
      http()
        .post(held + '/code')
        .send({ holdToken, ...client }),
      'CodeSent',
      202,
    );
    const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
    expect(code).toBeDefined();
    const confirmed = await response(
      http()
        .post(held + '/confirm')
        .send({
          holdToken,
          code,
          ...(details ? { promoCode: { code: promo.code }, wishes: { note: 'Quiet' } } : {}),
        }),
      'BookingConfirmed',
    );
    const visit = '/v1/public/appointments/' + confirmed.manageToken;
    const appointment = await response(http().get(visit), 'PublicAppointment');
    expect(appointment).toEqual(confirmed.appointment);
    expect(appointment).toMatchObject({
      id: holdId,
      salon: { phone, brandColor },
      wishes: { note: details ? 'Quiet' : null },
    });
    await empty(
      http()
        .post(visit + '/attendance')
        .send({ start: at(10) }),
    );
    const note = details ? null : 'Short';
    expect(
      await response(
        http()
          .put(visit + '/wishes')
          .send({ note }),
        'PublicAppointment',
      ),
    ).toMatchObject({ wishes: { note } });
    expect(
      await response(
        http()
          .post(visit + '/reschedule')
          .send({ start: at(14) }),
        'PublicAppointment',
      ),
    ).toMatchObject({ start: at(14) });
    expect(
      await response(
        http()
          .post(visit + '/cancel')
          .send(details ? { reason: 'Away' } : {}),
        'PublicAppointment',
      ),
    ).toMatchObject({ status: 'cancelled' });
  },
);

it('returns NOT_FOUND without personal data for every unknown public resource', async () => {
  const http = ctx.http;
  const salon = '/v1/public/locations/missing';
  const hold = '/v1/public/holds/invalid-id';
  const visit = '/v1/public/appointments/' + 'x'.repeat(43);
  const day = localToday(Date.now(), tz);
  const serviceId = crypto.randomUUID();
  const start = new Date(zonedToInstant(day, 10 * 60, tz)).toISOString();
  const holdToken = 'y'.repeat(43);
  async function notFound(request: Test) {
    const res = await request.expect(404);
    expectError(res.body, 'NOT_FOUND');
    expectNoPrivateData(res);
  }

  await notFound(http().get(salon));
  await notFound(http().get(salon + '/legal'));
  await notFound(
    http()
      .get(salon + '/availability')
      .query({ serviceId, from: day, to: day }),
  );
  await notFound(http().get(salon + '/free-today'));
  await notFound(
    http()
      .post(salon + '/holds')
      .send({ serviceId, start }),
  );
  await notFound(
    http()
      .post(hold + '/code')
      .send({ holdToken, ...client }),
  );
  await notFound(
    http()
      .post(hold + '/promo-code')
      .send({ holdToken, code: 'START' }),
  );
  await notFound(
    http()
      .post(hold + '/confirm')
      .send({ holdToken, code: '123456' }),
  );
  await notFound(
    http()
      .post(hold + '/release')
      .send({ holdToken }),
  );
  await notFound(http().get(visit));
  await notFound(
    http()
      .post(visit + '/attendance')
      .send({ start }),
  );
  await notFound(
    http()
      .put(visit + '/wishes')
      .send({ note: 'Short' }),
  );
  await notFound(
    http()
      .post(visit + '/cancel')
      .send({}),
  );
  await notFound(
    http()
      .post(visit + '/reschedule')
      .send({ start }),
  );
});
