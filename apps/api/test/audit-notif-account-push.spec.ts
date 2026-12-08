import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, PASSWORD, resetState, type TestContext } from './helpers';
import {
  at,
  bookInSalon,
  bookOnline,
  dayAhead,
  deliverPush,
  drainNow,
  outboxRows,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';

/**
 * Notification audit 08.12.2026 (docs/audit/notification-matrix.md), group "account e-mails,
 * staff web push edge cases and products put aside after booking".
 */

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

describe('N-ACC account e-mails (sent at once, not through the queue)', () => {
  it('N-ACC-01/02: verification and password reset in the account language; the link opens that language’s page (NB-5 fixed 08.12.2026)', async () => {
    await ctx
      .http()
      .post('/v1/auth/register')
      .send({ email: 'uk.user@example.com', password: PASSWORD, name: 'Оксана', locale: 'uk' })
      .expect(202);
    const verify = ctx.mail.lastTo('uk.user@example.com')!;
    expect(verify.lang).toBe('uk');
    expect(verify.text).toMatch(/https?:\/\/\S+\/uk\/verify-email\?token=\S+/);
    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'uk.user@example.com' })
      .expect((res) => expect(res.status).toBeLessThan(300));
    const reset = ctx.mail.lastTo('uk.user@example.com')!;
    expect(reset.lang).toBe('uk');
    expect(reset.text).toMatch(/\/uk\/reset-password\?token=\S+/);
    // Unknown address: same answer, no e-mail (no account enumeration).
    const before = ctx.mail.sent.length;
    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' })
      .expect((res) => expect(res.status).toBeLessThan(300));
    expect(ctx.mail.sent.length).toBe(before);
  });

  it('N-ACC-03/04/05: client app code (ru), invitation (uk, /uk/invite/ link) and business-app code', async () => {
    await ctx
      .http()
      .post('/v1/client/auth/code')
      .send({ email: 'ru.client@example.com', locale: 'ru' })
      .expect(202);
    const clientCode = ctx.mail.lastTo('ru.client@example.com')!;
    expect(clientCode.lang).toBe('ru');
    expect(clientCode.text).toMatch(/\b\d{6}\b/);

    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/invitations`)
      .set(salon.owner.auth)
      .send({
        email: 'new.master@example.com',
        role: 'staff',
        locationIds: [salon.locationId],
        locale: 'uk',
      })
      .expect(201);
    const invitation = ctx.mail.lastTo('new.master@example.com')!;
    expect(invitation.subject).toMatch(/Barber$/);
    expect(invitation.senderName).toBe('Barber');
    expect(invitation.text).toMatch(/\/uk\/invite\/\S+/);

    await ctx
      .http()
      .post('/v1/auth/code')
      .send({ email: 'new.master@example.com', locale: 'uk' })
      .expect(202);
    expect(ctx.mail.lastTo('new.master@example.com')!.text).toMatch(/\b\d{6}\b/);
  });
});

describe('N-PUSH staff web push edge cases', () => {
  const subscribe = (auth: { Authorization: string }, endpoint: string) =>
    ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(auth)
      .send({ endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } })
      .expect(204);

  it('N-PUSH-02: a device failing for a while is retried at most 3 times; a "gone" device is forgotten; a notification older than 1 hour is not pushed', async () => {
    const good = 'https://fcm.googleapis.com/fcm/send/good';
    const flaky = 'https://fcm.googleapis.com/fcm/send/flaky';
    const gone = 'https://fcm.googleapis.com/fcm/send/gone';
    for (const e of [good, flaky, gone]) await subscribe(salon.kasia.auth, e);
    ctx.push.failing.add(flaky);
    ctx.push.gone.add(gone);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    for (let i = 0; i < 5; i += 1) await deliverPush(ctx);
    // The good device got it once (not again on the retries of the flaky one).
    expect(ctx.push.sent.filter((p) => p.endpoint === good)).toHaveLength(1);
    const row = await ctx.prisma.notification.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    expect(row.pushAttempts).toBe(3);
    expect(row.pushedAt).toBeNull();
    expect(await ctx.prisma.pushSubscription.count({ where: { endpoint: gone } })).toBe(0);

    // An old notification (server was down > 1 hour) stays in the feed but is not pushed.
    ctx.push.failing.clear();
    ctx.push.sent.length = 0;
    await bookOnline(ctx, salon, at(dayAhead(4), 12), {
      name: 'Ewa',
      phone: '+48 600 100 201',
      email: 'ewa@example.com',
      locale: 'pl',
      acceptTerms: true,
    });
    await ctx.prisma.notification.updateMany({
      where: { pushedAt: null },
      data: { createdAt: new Date(Date.now() - 61 * 60_000) },
    });
    await deliverPush(ctx);
    expect(ctx.push.sent).toEqual([]);
  });

  it('N-PUSH-03: a specialist removed from the salon gets no push and no feed for it', async () => {
    await subscribe(salon.kasia.auth, 'https://fcm.googleapis.com/fcm/send/kasia');
    // Removing a member deletes the membership; the calendar profile keeps the account link.
    await ctx.prisma.membership.deleteMany({ where: { userId: salon.kasia.userId } });
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    await deliverPush(ctx);
    expect(ctx.push.sent).toEqual([]);
    expect(await ctx.prisma.notification.count({ where: { userId: salon.kasia.userId } })).toBe(0);
  });
});

describe('N-RES products put aside after the booking (NB-2 fixed 08.12.2026: the salon is told)', () => {
  it('N-RES-01: a product added to an existing visit by the manage link: a feed row (and push) for the salon, no e-mail', async () => {
    await ctx.prisma.product.create({
      data: {
        locationId: salon.locationId,
        name: 'Pomada',
        priceGrosze: 4500,
        stockQuantity: 5,
        inSalonShop: true,
      },
    });
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(4), 10));
    await drainNow(ctx);
    const feedBefore = await ctx.prisma.notification.count();
    const outboxBefore = (await outboxRows(ctx, appointmentId)).length;
    ctx.mail.clear();
    const list = await ctx
      .http()
      .get(`/v1/public/appointments/${manageToken}/products`)
      .expect(200);
    const product = list.body.available.find((p: { name: string }) => p.name === 'Pomada');
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/products`)
      .send({ productId: product.id, quantity: 1 })
      .expect((res) => expect(res.status).toBeLessThan(300));
    const reserved = await ctx.prisma.productReservation.count({
      where: { appointmentId, status: 'reserved' },
    });
    expect(reserved).toBe(1);
    await drainNow(ctx);
    // The master, the owners and the managers each get one row (test/owner-rules-0812.spec.ts).
    const added = await ctx.prisma.notification.findMany({
      where: { type: 'appointment.product_added' },
    });
    expect(added.length).toBeGreaterThan(0);
    expect(await ctx.prisma.notification.count()).toBe(feedBefore + added.length);
    expect(added.every((n) => n.appointmentId === appointmentId)).toBe(true);
    expect(added[0]!.data).toMatchObject({ by: 'client', products: ['Pomada ×1'] });
    expect((await outboxRows(ctx, appointmentId)).length).toBe(outboxBefore);
    expect(ctx.mail.sent).toEqual([]);
  });

  it('N-RES-02: a product waiting on the visit is listed in the client reminder (salon e-mail and feed at online booking: test/booking-products.spec.ts)', async () => {
    await bookInSalon(ctx, salon, at(dayAhead(4), 11));
    const visit = await ctx.prisma.appointment.findFirstOrThrow({});
    await ctx.prisma.productReservation.create({
      data: {
        appointmentId: visit.id,
        locationId: salon.locationId,
        name: 'Pomada',
        quantity: 2,
        unitPriceGrosze: 4500,
      },
    });
    await drainNow(ctx);
    const reminder = ctx.mail
      .allTo('jan@example.com')
      .find((m) => m.subject.startsWith('Przypomnienie'))!;
    expect(reminder.text).toContain('Czeka na Ciebie w salonie: Pomada × 2');
  });
});
