import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailTimeoutError } from '../src/mail/mail.service';
import { ShippingMail } from '../src/shop/shipping-mail';
import { at, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

/**
 * A code or a link the provider refused must not take away the one the person already has. One
 * nobody confirmed in time may still arrive, so it stays, and the previous one is over.
 */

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
afterEach(() => {
  vi.restoreAllMocks();
});

/** The next letter reaches the person, but the provider's answer does not come in time. */
const lateLetter = () =>
  vi.spyOn(ctx.mail, 'sendWithDeadline').mockImplementationOnce(async (message) => {
    await ctx.mail.send(message);
    throw new MailTimeoutError('Email send timed out');
  });

const lastCode = (to: string) => ctx.mail.lastTo(to)!.text.match(/\b(\d{6})\b/)![1]!;

describe('the booking code', () => {
  let salon: Salon;
  let hold: { holdId: string; holdToken: string };

  beforeEach(async () => {
    salon = await setUpSalon(ctx);
    const res = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId: salon.serviceId, staffId: salon.staffId, start: at(dayAhead(3), 10) })
      .expect(201);
    hold = res.body;
    ctx.mail.clear();
  });

  const send = (extra: object = {}) =>
    ctx
      .http()
      .post(`/v1/public/holds/${hold.holdId}/code`)
      .send({
        holdToken: hold.holdToken,
        name: 'Anna',
        phone: '+48600100200',
        email: CLIENT.email,
        locale: 'pl',
        acceptTerms: true,
        ...extra,
      });
  const confirm = (code: string) =>
    ctx
      .http()
      .post(`/v1/public/holds/${hold.holdId}/confirm`)
      .send({ holdToken: hold.holdToken, code });
  const stored = () =>
    ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: hold.holdId },
      select: {
        holdContact: true,
        locale: true,
        verificationCode: {
          select: { codeHash: true, email: true, attempts: true, sendCount: true, expiresAt: true },
        },
      },
    });

  it.each(['email', 'sms'])('keeps the previous code when a resend by %s fails', async (by) => {
    await send().expect(202);
    const code = lastCode(CLIENT.email);
    await confirm(code === '000000' ? '111111' : '000000').expect(400);
    const before = await stored();
    vi.spyOn(by === 'sms' ? ctx.sms : ctx.mail, 'send').mockRejectedValueOnce(new Error('down'));
    const failed = await send({ codeChannel: by, name: 'Ktoś Inny', locale: 'uk' });
    expect(failed.status).toBe(503);
    expectError(failed.body, by === 'sms' ? 'SMS_UNAVAILABLE' : 'EMAIL_UNAVAILABLE');
    expect(await stored()).toEqual(before);
    const done = await confirm(code).expect(200);
    expect(done.body.appointment.status).toBe('confirmed');
  });

  it('does not count undelivered codes, but the hourly limit still stops the tries', async () => {
    const down = vi.spyOn(ctx.sms, 'send').mockRejectedValue(new Error('down'));
    for (let i = 0; i < 5; i += 1) await send({ codeChannel: 'sms' }).expect(503);
    expect((await stored()).verificationCode).toBeNull();
    expect((await stored()).holdContact).toBeNull();
    expectError((await send({ codeChannel: 'sms' }).expect(429)).body, 'RATE_LIMITED');
    expect(down).toHaveBeenCalledTimes(5);
    for (let i = 0; i < 3; i += 1) await send().expect(202);
    expectError((await send().expect(429)).body, 'TOO_MANY_CODES');
  });

  it('answers 503 when the SMS gateway is silent; the code of a late SMS works', async () => {
    const real = ctx.sms.send.bind(ctx.sms);
    vi.spyOn(ctx.sms, 'send').mockImplementationOnce(async (message) => {
      await real(message);
      return new Promise<void>(() => {});
    });
    expectError(
      (await send({ codeChannel: 'sms' }).timeout(6000).expect(503)).body,
      'SMS_UNAVAILABLE',
    );
    expect((await stored()).verificationCode).toMatchObject({ attempts: 0, sendCount: 1 });
    await confirm(ctx.sms.sent.at(-1)!.text.match(/\b(\d{6})\b/)![1]!).expect(200);
  }, 10_000);

  it('a late letter: its code works, the previous one does not, and the send counts', async () => {
    await send().expect(202);
    const previous = lastCode(CLIENT.email);
    lateLetter();
    expectError((await send({ name: 'Anna Nowa' }).expect(503)).body, 'EMAIL_UNAVAILABLE');
    const code = lastCode(CLIENT.email);
    expect(await stored()).toMatchObject({
      holdContact: { name: 'Anna Nowa' },
      verificationCode: { attempts: 0, sendCount: 2 },
    });
    if (previous !== code) await confirm(previous).expect(400);
    await confirm(code).expect(200);
  });

  it('late letters do not give sends back', async () => {
    for (let i = 0; i < 3; i += 1) {
      lateLetter();
      await send().expect(503);
    }
    expectError((await send().expect(429)).body, 'TOO_MANY_CODES');
  });

  it('a late failure leaves a newer code alone; no transaction is open while sending', async () => {
    const real = ctx.mail.send.bind(ctx.mail);
    vi.spyOn(ctx.mail, 'send').mockImplementationOnce(async () => {
      // The newer request needs the same rows: it would wait for an open transaction.
      vi.mocked(ctx.mail.send).mockImplementation(real);
      await send({ name: 'Anna Nowa' }).expect(202);
      throw new Error('down');
    });
    await send().expect(503);
    expect((await stored()).holdContact).toMatchObject({ name: 'Anna Nowa' });
    expect((await stored()).verificationCode?.sendCount).toBe(2);
    await confirm(lastCode(CLIENT.email)).expect(200);
  });
});

describe('sign-in and registration', () => {
  const email = 'kasia@example.com';

  it.each([
    ['staff', '/v1/auth/code', '/v1/auth/code/verify'],
    ['client', '/v1/client/auth/code', '/v1/client/auth/verify'],
  ])('%s: the previous code works after a failed resend', async (who, request, verify) => {
    if (who === 'staff') await signUp(ctx, email);
    await ctx.http().post(request).send({ email }).expect(202);
    const code = lastCode(email);
    const row = () =>
      who === 'staff'
        ? ctx.prisma.staffLoginCode.findUnique({ where: { email } })
        : ctx.prisma.clientLoginCode.findUnique({ where: { email } });
    await ctx
      .http()
      .post(verify)
      .send({ email, code: code === '000000' ? '111111' : '000000', clientType: 'mobile' })
      .expect(400);
    const before = await row();
    ctx.mail.failNext(1);
    // The staff answer never tells whether the address is known.
    const status = who === 'staff' ? 202 : 503;
    await ctx.http().post(request).send({ email }).expect(status);
    expect(await row()).toEqual(before);
    await ctx.http().post(verify).send({ email, code, clientType: 'mobile' }).expect(200);
  });

  it.each([
    ['staff', '/v1/auth/code', '/v1/auth/code/verify', 202],
    ['client', '/v1/client/auth/code', '/v1/client/auth/verify', 503],
  ])('%s: only the code of a late letter works', async (who, request, verify, status) => {
    if (who === 'staff') await signUp(ctx, email);
    await ctx.http().post(request).send({ email }).expect(202);
    const previous = lastCode(email);
    lateLetter();
    await ctx.http().post(request).send({ email }).expect(status);
    const code = lastCode(email);
    const enter = (value: string) =>
      ctx.http().post(verify).send({ email, code: value, clientType: 'mobile' });
    if (previous !== code) await enter(previous).expect(400);
    await enter(code).expect(200);
  });

  it('staff: the SMS is sent after the transaction; a newer code survives a late failure', async () => {
    const phone = '+48600100200';
    await ctx.prisma.user.create({ data: { phone, email, name: 'Kasia', passwordHash: 'unused' } });
    vi.spyOn(ctx.sms, 'send').mockImplementationOnce(async () => {
      await ctx.http().post('/v1/auth/code').send({ email }).expect(202);
      throw new Error('down');
    });
    await ctx.http().post('/v1/auth/code').send({ phone }).expect(503);
    const code = lastCode(email);
    await ctx.http().post('/v1/auth/code/verify').send({ email, code }).expect(200);
  });

  it('registration can be repeated when the confirmation email was not sent', async () => {
    const body = { email, password: 'correct horse battery', name: 'Kasia', locale: 'pl' };
    ctx.mail.failNext(1);
    await ctx.http().post('/v1/auth/register').send(body).expect(500);
    await ctx.http().post('/v1/auth/register').send(body).expect(202);
    expect(ctx.mail.allTo(email)).toHaveLength(1);
    const token = ctx.mail.lastTo(email)!.text.match(/token=([\w%-]+)/)![1]!;
    await ctx
      .http()
      .post('/v1/auth/verify-email')
      .send({ token: decodeURIComponent(token) })
      .expect(200);
  });

  it.each(['/v1/auth/resend-verification', '/v1/auth/forgot-password'])(
    'the link already sent keeps working when %s fails',
    async (path) => {
      const body = { email, password: 'correct horse battery', name: 'Kasia', locale: 'pl' };
      await ctx.http().post('/v1/auth/register').send(body).expect(202);
      if (path.includes('forgot')) await ctx.http().post(path).send({ email }).expect(202);
      const live = () =>
        ctx.prisma.emailToken.findMany({ where: { usedAt: null }, orderBy: { id: 'asc' } });
      const before = await live();
      ctx.mail.failNext(1);
      await ctx.http().post(path).send({ email }).expect(500);
      expect(await live()).toEqual(before);
      lateLetter();
      await ctx.http().post(path).send({ email }).expect(500);
      // The link of the late letter works instead of the previous one, never both.
      const after = await live();
      expect(after).toHaveLength(before.length);
      expect(before).not.toContainEqual(after.at(-1));
    },
  );

  it('registration can be repeated after a timeout', async () => {
    const body = { email, password: 'correct horse battery', name: 'Kasia', locale: 'pl' };
    lateLetter();
    await ctx.http().post('/v1/auth/register').send(body).expect(500);
    expect(await ctx.prisma.user.count({ where: { email } })).toBe(0);
    await ctx.http().post('/v1/auth/register').send(body).expect(202);
    expect(ctx.mail.allTo(email)).toHaveLength(2);
  });
});

describe('the shop', () => {
  let salon: Salon;
  beforeEach(async () => {
    salon = await setUpSalon(ctx);
    const { body } = await ctx.http().get(salon.base).set(salon.owner.auth).expect(200);
    await ctx
      .http()
      .patch(salon.base)
      .set(salon.owner.auth)
      .send({ version: body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    ctx.mail.clear();
  });

  it('keeps the previous order code when a resend fails', async () => {
    const send = () =>
      ctx
        .http()
        .post(`/v1/public/locations/${salon.slug}/shop/orders/code`)
        .send({ email: CLIENT.email });
    ctx.mail.failNext(1);
    await send().expect(503);
    expect(await ctx.prisma.shopOrderCode.count()).toBe(0);
    await send().expect(202);
    const before = await ctx.prisma.shopOrderCode.findMany();
    ctx.mail.failNext(1);
    await send().expect(503);
    expect(await ctx.prisma.shopOrderCode.findMany()).toEqual(before);
    lateLetter();
    await send().expect(503);
    const [late, ...others] = await ctx.prisma.shopOrderCode.findMany();
    expect(others).toEqual([]);
    expect(late!.digest).not.toBe(before[0]!.digest);
  });

  it('stops repeating an order letter nobody accepted for five days', async () => {
    const order = await ctx.prisma.shopOrder.create({
      data: {
        locationId: salon.locationId,
        email: CLIENT.email,
        name: 'Anna',
        phone: '+48600100200',
        tokenHash: 'x',
        locale: 'pl',
        originCountry: 'PL',
        shippingCurrency: 'PLN',
        currency: 'PLN',
        shippingGrosze: 0,
        totalGrosze: 3000,
      },
    });
    const letter = async (recipient: string, age: number) => {
      const hex = (Date.now() - age).toString(16).padStart(12, '0');
      await ctx.prisma.shopOrderMail.create({
        data: {
          id: `${hex.slice(0, 8)}-${hex.slice(8)}-7abc-9abc-0123456789ab`,
          orderId: order.id,
          recipient,
          locale: 'pl',
          subject: 'Zamówienie przyjęte',
          text: 'x',
        },
      });
    };
    const hour = 3_600_000;
    await letter('old@example.com', 121 * hour);
    await letter('late@example.com', 119 * hour);
    await letter('new@example.com', 0);
    await ctx.app.get(ShippingMail).flush();
    expect(ctx.mail.sent.map((m) => m.to)).toEqual(['late@example.com', 'new@example.com']);
    // Kept with the order, only not sent.
    expect(await ctx.prisma.shopOrderMail.findMany()).toMatchObject([
      { recipient: 'old@example.com' },
    ]);
  });
});
