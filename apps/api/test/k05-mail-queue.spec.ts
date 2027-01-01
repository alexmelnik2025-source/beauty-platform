import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ShippingMail } from '../src/shop/shipping-mail';
import { at, CLIENT, dayAhead, lastCode, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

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
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(['email', 'sms'])(
  'a failed %s resend preserves the code, contact and remaining sends',
  async (codeChannel) => {
    const {
      body: { holdId, holdToken },
    } = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ staffId: salon.staffId, serviceId: salon.serviceId, start: at(dayAhead(3), 10) })
      .expect(201);
    const send = (extra = {}) =>
      ctx
        .http()
        .post(`/v1/public/holds/${holdId}/code`)
        .send({ ...CLIENT, holdToken, ...extra });
    await send().expect(202);
    await send().expect(202);
    const stored = () =>
      ctx.prisma.verificationCode.findUniqueOrThrow({
        where: { appointmentId: holdId },
        omit: { updatedAt: true },
      });
    const previous = await stored();
    if (codeChannel === 'sms')
      vi.spyOn(ctx.sms, 'send').mockRejectedValueOnce(new Error('private gateway details'));
    else ctx.mail.failNext(1);
    const response = await send({ codeChannel, name: 'Other client' });
    expect.soft(await stored()).toEqual(previous);
    expect(response.status).toBe(503);
    expectError(response.body, codeChannel === 'sms' ? 'SMS_UNAVAILABLE' : 'EMAIL_UNAVAILABLE');
    expect(response.text).not.toContain('private gateway details');
    const hold = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } });
    expect(hold.holdContact).toMatchObject({ name: CLIENT.name, codeChannel: 'email' });
    await send().expect(202);
    await send().expect(429);
    await ctx
      .http()
      .post(`/v1/public/holds/${holdId}/confirm`)
      .send({ holdToken, code: lastCode(ctx, CLIENT.email) })
      .expect(200);
  },
);

it('bounds a silent email provider; only the code of the late letter works', async () => {
  const send = () => ctx.http().post('/v1/client/auth/code').send({ email: CLIENT.email });
  await send().expect(202);
  const previous = lastCode(ctx, CLIENT.email);
  const deliver = ctx.mail.send.bind(ctx.mail);
  vi.spyOn(ctx.mail, 'send').mockImplementationOnce(async (message) => {
    await deliver(message);
    return new Promise<void>(() => {});
  });
  await send().timeout(12000).expect(503);
  const code = lastCode(ctx, CLIENT.email);
  const verify = (value: string) =>
    ctx.http().post('/v1/client/auth/verify').send({ email: CLIENT.email, code: value });
  if (previous !== code) await verify(previous).expect(400);
  await verify(code).expect(200);
}, 20000);

it('retires old failed shop mail, delivers the next letter and retries recent failures', async () => {
  const order = await ctx.prisma.shopOrder.create({
    data: {
      locationId: salon.locationId,
      tokenHash: 'k05',
      name: CLIENT.name,
      email: CLIENT.email,
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 0,
      totalGrosze: 100,
    },
  });
  const data = { orderId: order.id, locale: 'pl' as const, subject: 'Order', text: 'Order' };
  const old = '018f0000-0000-7000-8000-000000000001';
  await ctx.prisma.shopOrderMail.createMany({
    data: [
      { ...data, id: old, recipient: 'old@example.com' },
      { ...data, recipient: 'recent@example.com' },
      { ...data, recipient: CLIENT.email },
    ],
  });
  const send = ctx.mail.send.bind(ctx.mail);
  vi.spyOn(ctx.mail, 'send').mockImplementation(async (message, options) => {
    if (message.to !== CLIENT.email) throw new Error('Rejected');
    await send(message, options);
  });
  const worker = ctx.app.get(ShippingMail);
  await worker.flush();
  expect(ctx.mail.allTo(CLIENT.email)).toHaveLength(1);
  const pending = await ctx.prisma.shopOrderMail.findMany({
    where: { id: { not: old } },
  });
  expect(pending.map((row) => row.recipient)).toEqual(['recent@example.com']);
  expect(pending[0]!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  vi.restoreAllMocks();
  await ctx.prisma.shopOrderMail.updateMany({
    where: { id: pending[0]!.id },
    data: { nextAttemptAt: new Date(0) },
  });
  await worker.flush();
  expect(ctx.mail.allTo('recent@example.com')).toHaveLength(1);
  expect(ctx.mail.allTo('old@example.com')).toHaveLength(0);
});

it('keeps the previous shop code when the provider rejects a resend', async () => {
  const send = () =>
    ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/shop/orders/code`)
      .send({ email: CLIENT.email });
  await send().expect(202);
  const stored = () =>
    ctx.prisma.shopOrderCode.findFirstOrThrow({ where: { email: CLIENT.email } });
  const previous = await stored();
  ctx.mail.failNext(1);
  await send().expect(503);
  expect(await stored()).toEqual(previous);
});

it('keeps the previous staff code and the neutral email response on failed delivery', async () => {
  const email = 'owner@example.com';
  const send = () => ctx.http().post('/v1/auth/code').send({ email });
  await send().expect(202);
  const stored = () => ctx.prisma.staffLoginCode.findUniqueOrThrow({ where: { email } });
  const previous = await stored();
  ctx.mail.failNext(1);
  await send().expect(202);
  expect(await stored()).toEqual(previous);
});
