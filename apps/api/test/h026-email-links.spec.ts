import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  at,
  bookOnline,
  CLIENT,
  dayAhead,
  drainDue,
  lastCode,
  setUpSalon,
} from './audit-notif-helpers';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { ShippingMail } from '../src/shop/shipping-mail';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { createOffer, openSalon, pickupSlots } from './market-fixture';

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

function onlyError(code: string, message: string) {
  return ({ body }: { body: unknown }) => {
    expect(body).toEqual({ error: { code, message, requestId: expect.any(String) } });
  };
}

describe('invitation email', () => {
  it.each(['expired', 'revoked', 'accepted'])(
    'hides the address and team once %s',
    async (state) => {
      const owner = await signUp(ctx, 'owner@example.com');
      const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'North');
      const email = 'invited@example.com';
      const user = await signUp(ctx, email);
      const invitations = `/v1/organizations/${orgId}/invitations`;
      const { body: sent } = await ctx
        .http()
        .post(invitations)
        .set(owner.auth)
        .send({ email, role: 'staff', locationIds: [locationId] })
        .expect(201);
      const token = /\/invite\/(\S+)/.exec(ctx.mail.lastTo(email)!.text)![1];
      const link = `/v1/invitations/${token}`;
      expect((await ctx.http().get(link).expect(200)).body).toMatchObject({
        status: 'pending',
        organizationName: 'North',
        email,
        role: 'staff',
      });
      if (state === 'accepted') {
        await ctx.http().post('/v1/auth/code').send({ email, locale: 'pl' }).expect(202);
        await ctx
          .http()
          .post('/v1/auth/code/verify')
          .send({ email, code: lastCode(ctx, email), clientType: 'web', locale: 'pl' })
          .expect(200);
      }
      if (state === 'revoked')
        await ctx
          .http()
          .delete(invitations + '/' + sent.id)
          .set(owner.auth)
          .expect(204);
      if (state === 'expired')
        await ctx.prisma.invitation.update({
          where: { id: sent.id },
          data: { expiresAt: new Date(0) },
        });

      const gone = onlyError('INVITATION_EXPIRED', 'This invitation is no longer valid');
      const accepted = onlyError(
        'INVITATION_ACCEPTED',
        'This invitation has already been accepted',
      );
      await ctx.http().post(`${link}/accept`).set(user.auth).expect(410).expect(gone);
      await ctx
        .http()
        .get(link)
        .expect(410)
        .expect(state === 'accepted' ? accepted : gone);
      expect(
        await ctx.prisma.membership.count({
          where: { userId: user.userId, organizationId: orgId },
        }),
      ).toBe(state === 'accepted' ? 1 : 0);
    },
  );
});

describe('visit and review emails', () => {
  function path(pattern: RegExp) {
    const token = pattern.exec(ctx.mail.lastTo(CLIENT.email)!.text)![1];
    return `/v1/public/appointments/${token}`;
  }

  it('reopening a cancelled visit shows its status and does not cancel the replacement', async () => {
    const salon = await setUpSalon(ctx);
    const start = at(dayAhead(3), 10);
    const { appointmentId: id } = await bookOnline(ctx, salon, start);
    await drainDue(ctx);
    const link = path(/\/pl\/m\/([\w-]+)/);
    const cancel = () => ctx.http().post(`${link}/cancel`).send({});
    await cancel().expect(200);
    const next = await bookOnline(ctx, salon, start, {
      ...CLIENT,
      email: 'next@example.com',
      phone: '+48600700800',
      name: 'Next client',
    });
    expect((await ctx.http().get(link).expect(200)).body).toMatchObject({
      id,
      status: 'cancelled',
      canChange: false,
    });
    expect((await cancel().expect(409)).body.error.code).toBe('TOO_LATE_TO_CHANGE');
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: next.appointmentId } }),
    ).toMatchObject({ status: 'confirmed' });
  });

  it.each(['expiry', 'deletion'])(
    'keeps links scoped to one visit and refuses reads and writes after %s',
    async (end) => {
      const salon = await setUpSalon(ctx);
      const { appointmentId: id } = await bookOnline(ctx, salon, at(dayAhead(3), 10), {
        ...CLIENT,
        marketingConsent: true,
      });
      await drainDue(ctx);
      const manage = path(/\/pl\/m\/([\w-]+)/);
      expect((await ctx.http().get(manage).expect(200)).body).toMatchObject({
        id,
        status: 'confirmed',
        salon: { slug: salon.slug },
      });

      const endAt = new Date(Date.now() - 4 * 3_600_000);
      await ctx.prisma.appointment.update({
        where: { id },
        data: {
          status: 'completed',
          startAt: new Date(endAt.getTime() - 1_800_000),
          endAt,
          blockedUntil: endAt,
        },
      });
      await ctx.prisma.reviewSettings.create({
        data: { locationId: salon.locationId, enabled: true },
      });
      expect(await ctx.app.get(ReviewRequestService).run()).toBe(1);
      await drainDue(ctx);
      const reviewLink = path(/\/pl\/m\/([\w-]+)#review/);
      const review = reviewLink + '/review';
      expect((await ctx.http().get(reviewLink).expect(200)).body).toMatchObject({
        id,
        status: 'completed',
      });
      expect((await ctx.http().get(review).expect(200)).body).toMatchObject({
        canReview: true,
        review: null,
      });
      const feedback = { rating: 5, text: 'Private feedback', private: true };
      await ctx.http().put(review).send(feedback).expect(200);
      expect((await ctx.http().get(review).expect(200)).body.review).toMatchObject(feedback);
      await ctx.http().put(review).send(feedback).expect(200);
      expect(await ctx.prisma.visitReview.count({ where: { appointmentId: id } })).toBe(1);

      if (end === 'expiry') {
        await ctx.prisma.appointmentAccessToken.updateMany({
          where: { appointmentId: id },
          data: { expiresAt: new Date(0) },
        });
      } else {
        await ctx.prisma.appointment.delete({ where: { id } });
      }
      const missing = onlyError('NOT_FOUND', 'Appointment not found');
      for (const link of [manage, reviewLink]) {
        await ctx.http().get(link).expect(404).expect(missing);
        await ctx.http().get(`${link}/review`).expect(404).expect(missing);
        await ctx.http().put(`${link}/review`).send({ rating: 1 }).expect(404).expect(missing);
      }
      await ctx.http().post(`${manage}/cancel`).send({}).expect(404).expect(missing);
      const saved = await ctx.prisma.visitReview.findUnique({ where: { appointmentId: id } });
      if (end === 'expiry') expect(saved).toMatchObject(feedback);
      else expect(saved).toBeNull();
    },
  );
});

it('a reusable order link shows only that pickup, without the name from the salon client card', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const salon = await openSalon(ctx, owner, 'North');
  const { id: productId } = await createOffer(ctx, salon, 'Comb', 2500);
  const name = 'Private client name';
  const email = 'buyer@example.com';
  await ctx.prisma.customer.create({
    data: { organizationId: salon.orgId, name, email, phone: '+48600700800' },
  });
  const checkout = `/v1/public/locations/${salon.slug}/shop`;
  await ctx
    .http()
    .post(checkout + '/orders/code')
    .send({ email })
    .expect(202);
  const pickupAt = (await pickupSlots(ctx, salon)).at(-1);
  const { body: order } = await ctx
    .http()
    .post(checkout + '/pickups')
    .send({
      email,
      code: lastCode(ctx, email),
      pickupAt,
      items: [{ productId, quantity: 1 }],
    })
    .expect(201);
  await ctx.app.get(ShippingMail).flush();
  const link = /\/v1\/public\/shop\/orders\/\w+/.exec(ctx.mail.lastTo(email)!.text)![0];

  const otherOwner = await signUp(ctx, 'other@example.com');
  const other = await createOrgWithLocation(ctx, otherOwner, 'South');
  const orders = (s: typeof other) =>
    `/v1/organizations/${s.orgId}/locations/${s.locationId}/shop/orders`;
  await ctx
    .http()
    .post(`${orders(other)}/${order.id}/status`)
    .set(otherOwner.auth)
    .send({ status: 'accepted' })
    .expect(404);
  expect(
    (await ctx.http().get(orders(salon)).set(owner.auth).expect(200)).body.orders,
  ).toMatchObject([{ id: order.id, name, status: 'new' }]);
  await ctx
    .http()
    .get(`/v1/public/shop/orders/${order.id}`)
    .expect(404)
    .expect(onlyError('NOT_FOUND', 'Order not found'));

  for (const status of ['new', 'accepted']) {
    if (status === 'accepted')
      await ctx
        .http()
        .post(`${orders(salon)}/${order.id}/status`)
        .set(owner.auth)
        .send({ status })
        .expect(200);
    const { body } = await ctx.http().get(link).expect(200);
    expect(body).toMatchObject({
      id: order.id,
      locationId: salon.locationId,
      pickupAt,
      status,
      name: '#' + order.id.slice(0, 8).toUpperCase(),
      email: null,
      phone: null,
      street: null,
      postalCode: null,
      city: null,
      items: [{ productId, quantity: 1 }],
    });
    expect(body).not.toHaveProperty('editToken');
  }
});
