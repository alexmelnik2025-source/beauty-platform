import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

it('keeps arrival and cash settlement distinct for the specialist, owner and client', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const specialist = await signUp(ctx, 'staff@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio');
  const db = ctx.prisma;
  await db.membership.create({
    data: {
      organizationId: orgId,
      userId: specialist.userId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  const staff = await db.staffMember.create({
    data: { locationId, displayName: 'Anna', userId: specialist.userId },
  });
  const service = await db.service.create({
    data: { locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 9050 },
  });
  const email = 'ewa@example.com';
  const customer = await db.customer.create({
    data: { organizationId: orgId, name: 'Ewa', phone: '+48600700800', email },
  });
  const startAt = new Date(Date.now() - 10 * 60000);
  const endAt = new Date(+startAt + 30 * 60000);
  const visit = await db.appointment.create({
    data: {
      locationId,
      staffId: staff.id,
      serviceId: service.id,
      customerId: customer.id,
      status: 'confirmed',
      source: 'manual',
      durationMinutes: 30,
      bufferMinutes: 0,
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 9050,
    },
  });
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  const clientView = async () =>
    (
      await ctx
        .http()
        .get('/v1/client/appointments/' + visit.id)
        .set('Authorization', 'Bearer ' + session.body.token)
        .expect(200)
    ).body;

  const path = `/v1/organizations/${orgId}/locations/${locationId}/appointments/${visit.id}`;
  const ownerView = async () => (await ctx.http().get(path).set(owner.auth).expect(200)).body;
  const other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Other');
  const confirmed = await ctx.http().get(path).set(specialist.auth).expect(200);
  expect(confirmed.body).toMatchObject({ status: 'confirmed', priceGrosze: null, paidAt: null });
  const arrival = { version: confirmed.body.version, status: 'completed' };
  await ctx
    .http()
    .post(path + '/status')
    .set(other.auth)
    .send(arrival)
    .expect(404);
  expect(await ownerView()).toMatchObject({
    status: 'confirmed',
    version: visit.version,
    paidAt: null,
  });
  const { body: arrived } = await ctx
    .http()
    .post(path + '/status')
    .set(specialist.auth)
    .send(arrival)
    .expect(200);
  expect(arrived).toMatchObject({ status: 'completed', paidAt: null, priceGrosze: 9050 });
  expect(await ownerView()).toMatchObject({
    status: 'completed',
    paidAt: null,
    version: arrived.version,
  });
  const unpaid = await clientView();
  expect(unpaid.status).toBe('completed');
  expect(unpaid).not.toHaveProperty('payment');

  const payment = {
    version: arrived.version,
    paid: true,
    checkout: { method: 'cash', tipGrosze: 0, totalGrosze: 9050 },
  };
  await ctx
    .http()
    .post(path + '/payment')
    .set(other.auth)
    .send(payment)
    .expect(404);
  expect(await ownerView()).toMatchObject({ paidAt: null, version: arrived.version });
  const pay = () =>
    ctx
      .http()
      .post(path + '/payment')
      .set(specialist.auth)
      .send(payment);
  const results = await Promise.all([pay(), pay()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const paid = results.find((r) => r.status === 200)!.body;
  expect(paid.paidAt).toEqual(expect.any(String));
  expect(await ownerView()).toMatchObject({
    status: 'completed',
    paidAt: paid.paidAt,
    version: paid.version,
    priceGrosze: 9050,
    paymentMethod: 'cash',
    checkoutMethod: 'cash',
  });
  expect(await clientView()).toMatchObject({
    status: 'completed',
    service: { priceGrosze: 9050 },
    payment: { bonusGrosze: 0, vouchers: [] },
  });
});
