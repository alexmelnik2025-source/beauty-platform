import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ShippingMail } from '../src/shop/shipping-mail';
import {
  at,
  bookOnline,
  CLIENT,
  dayAhead,
  deliverPush,
  drainNow,
  outboxRows,
  SALON_EMAIL,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, LEGAL_TEXTS, resetState, type TestContext } from './helpers';

/**
 * J077: mail, the client's phone (Expo) and the staff's phone (web push) are all down at once.
 * What people do in the salon is saved; what nobody received goes out once after the outage.
 */

const PHONE = 'ExponentPushToken[AnnaPhone0000001]';
const DESK = 'https://fcm.googleapis.com/fcm/send/desk';

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  await ctx
    .http()
    .post('/v1/me/push-subscriptions')
    .set(salon.kasia.auth)
    .send({ endpoint: DESK, keys: { p256dh: 'BPublicKeyOfTheDevice_123', auth: 'AuthSecret_456' } })
    .expect(204);
});

const outage = () => vi.spyOn(ctx.mail, 'send').mockRejectedValue(new Error('provider is down'));

it('books, moves and cancels while every service is down, and tells the truth afterwards', async () => {
  // The client is signed in with a phone; only the code was still delivered.
  await ctx.http().post('/v1/client/auth/code').send({ email: CLIENT.email }).expect(202);
  const code = ctx.mail.lastTo(CLIENT.email)!.text.match(/\b(\d{6})\b/)![1];
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: CLIENT.email, code, clientType: 'mobile' })
    .expect(200);
  const anna = { Authorization: `Bearer ${session.body.token}` };
  await ctx
    .http()
    .post('/v1/client/push-devices')
    .set(anna)
    .send({ token: PHONE, platform: 'ios' })
    .expect(204);

  const kept = await bookOnline(ctx, salon, at(dayAhead(3), 10));
  const cancelled = await bookOnline(ctx, salon, at(dayAhead(3), 12));
  ctx.mail.clear();
  const down = outage();
  ctx.clientPush.failing = true;
  ctx.push.failing.add(DESK);
  await drainNow(ctx);
  await deliverPush(ctx);

  const { version } = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: kept.appointmentId },
  });
  await ctx
    .http()
    .post(`${salon.base}/appointments/${kept.appointmentId}/reschedule`)
    .set(salon.owner.auth)
    .send({ version, start: at(dayAhead(4), 15) })
    .expect(200);
  await ctx
    .http()
    .post(`/v1/public/appointments/${cancelled.manageToken}/cancel`)
    .set('Idempotency-Key', 'j077-cancel')
    .send({})
    .expect(200);
  await drainNow(ctx);
  await deliverPush(ctx);
  expect(down).toHaveBeenCalled();
  expect(ctx.mail.sent).toEqual([]);
  expect(ctx.push.sent).toEqual([]);

  const visits = await ctx.prisma.appointment.findMany({ orderBy: { createdAt: 'asc' } });
  expect(visits.map((v) => [v.id, v.status, v.startAt.toISOString()])).toEqual([
    [kept.appointmentId, 'confirmed', at(dayAhead(4), 15)],
    [cancelled.appointmentId, 'cancelled', at(dayAhead(3), 12)],
  ]);

  // Everything is back: twice, so that nothing goes a second time.
  down.mockRestore();
  ctx.clientPush.failing = false;
  ctx.push.failing.clear();
  for (let i = 0; i < 2; i += 1) {
    await ctx.prisma.notificationOutbox.updateMany({
      where: { status: 'pending', type: { startsWith: 'client_reminder' } },
      data: { status: 'skipped' },
    });
    await drainNow(ctx);
    await deliverPush(ctx);
  }
  const open = (await outboxRows(ctx, kept.appointmentId)).concat(
    await outboxRows(ctx, cancelled.appointmentId),
  );
  expect(open.filter((row) => row.status === 'pending' || row.status === 'failed')).toEqual([]);
  const client = ctx.mail.allTo(CLIENT.email).map((m) => m.subject);
  expect(new Set(client).size).toBe(client.length);
  expect(client.filter((s) => /odwołan|anulowan/i.test(s))).toHaveLength(1);
  // The staff's phone hears about the cancellation once, not about a visit that is gone.
  expect(ctx.push.sent.length).toBeGreaterThan(0);
  expect(new Set(ctx.push.sent.map((p) => p.title + p.body)).size).toBe(ctx.push.sent.length);
});

it('keeps a shop order and its letters through an outage, and one bad mailbox delays nobody else', async () => {
  const settings = await ctx.http().get(salon.base).set(salon.owner.auth).expect(200);
  await ctx
    .http()
    .patch(salon.base)
    .set(salon.owner.auth)
    .send({
      version: settings.body.version,
      onlineBookingEnabled: true,
      ...LEGAL_TEXTS,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
      freeShippingFromGrosze: 9000,
      shippingNote: 'Kurier',
    })
    .expect(200);
  const product = await ctx
    .http()
    .post(`${salon.base}/products`)
    .set(salon.owner.auth)
    .send({ name: 'Wosk', priceGrosze: 3000, stockQuantity: 5, inSalonShop: true })
    .expect(201);
  const shop = `/v1/public/locations/${salon.slug}/shop/orders`;
  await ctx.http().post(`${shop}/code`).send({ email: CLIENT.email }).expect(202);
  const code = ctx.mail.lastTo(CLIENT.email)!.text.match(/\b\d{6}\b/)![0];
  ctx.mail.clear();

  const letters = ctx.app.get(ShippingMail);
  const down = outage();
  const order = await ctx
    .http()
    .post(shop)
    .send({
      name: 'Anna',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      locale: 'pl',
      email: CLIENT.email,
      code,
      items: [{ productId: product.body.id, quantity: 1 }],
    })
    .expect(201);
  await letters.flush();
  await ctx
    .http()
    .post(`${salon.base}/shop/orders/${order.body.id}/status`)
    .set(salon.owner.auth)
    .send({ status: 'accepted' })
    .expect(200);
  await letters.flush();
  await letters.flush();
  expect(ctx.mail.sent).toEqual([]);
  expect(await ctx.prisma.shopOrderMail.count()).toBe(3);
  down.mockRestore();

  // Back again, but the salon's own mailbox still refuses.
  const send = ctx.mail.send.bind(ctx.mail);
  const picky = vi.spyOn(ctx.mail, 'send').mockImplementation(async (message, options) => {
    if (message.to === SALON_EMAIL) throw new Error('Mailbox unavailable');
    await send(message, options);
  });
  await ctx.prisma.shopOrderMail.updateMany({ data: { nextAttemptAt: new Date(0) } });
  for (let i = 0; i < 3; i += 1) await letters.flush();
  expect(ctx.mail.allTo(CLIENT.email).map((m) => m.subject)).toEqual([
    'Nowe zamówienie',
    'Zamówienie przyjęte',
  ]);
  expect(await ctx.prisma.shopOrderMail.findMany()).toMatchObject([{ recipient: SALON_EMAIL }]);

  picky.mockRestore();
  await ctx.prisma.shopOrderMail.updateMany({ data: { nextAttemptAt: new Date(0) } });
  for (let i = 0; i < 2; i += 1) await letters.flush();
  expect(ctx.mail.allTo(SALON_EMAIL)).toHaveLength(1);
  expect(await ctx.prisma.shopOrderMail.count()).toBe(0);
});
