import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { LogSmsService } from '../src/sms/sms.service';
import {
  codeFromEmail,
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const phone = '+48600100200';
const email = 'staff@example.com';
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  await ctx.prisma.user.create({ data: { phone, email, name: 'Kasia', passwordHash: 'unused' } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const requestCode = (number = phone) => ctx.http().post('/v1/auth/code').send({ phone: number });
const stored = () => ctx.prisma.staffLoginCode.findUnique({ where: { phone } });

it('sends one usable SMS for twenty simultaneous requests to the same number', async () => {
  const replies = await Promise.all(
    Array.from({ length: 20 }, (_, i) => requestCode(i % 2 ? phone : '+48 600 100 200')),
  );
  const accepted = replies.filter((r) => r.status === 202);
  expect(accepted).toHaveLength(5);
  expect(replies.filter((r) => r.status === 429)).toHaveLength(15);
  expect(ctx.sms.sent).toHaveLength(1);
  const pending = await stored();
  for (const reply of accepted) {
    expect(reply.body.codeExpiresAt).toBe(pending?.expiresAt.toISOString());
  }
  const code = ctx.sms.lastTo(phone)?.text.match(/\d{6}/)?.[0];
  await ctx.http().post('/v1/auth/code/verify').send({ phone, code }).expect(200);
});

it('limits a hundred different recipients from one IP to twenty messages', async () => {
  const phones = Array.from({ length: 100 }, (_, i) => `+${48600101000 + i}`);
  await ctx.prisma.user.createMany({
    data: phones.map((number, i) => ({
      phone: number,
      email: `staff${i}@example.com`,
      name: 'Staff',
      passwordHash: 'unused',
    })),
  });
  const replies = await Promise.all(phones.map(requestCode));
  expect(replies.filter((r) => r.status === 202)).toHaveLength(20);
  expect(replies.filter((r) => r.status === 429)).toHaveLength(80);
  expect(ctx.sms.sent).toHaveLength(20);
});

it('preserves the previous code and attempts when the gateway rejects a resend', async () => {
  await requestCode().expect(202);
  const previous = await ctx.prisma.staffLoginCode.update({
    where: { phone },
    data: { attempts: 2 },
  });
  vi.spyOn(ctx.sms, 'send').mockRejectedValueOnce(new Error('Gateway rejected the message'));
  const failed = await requestCode();
  expect.soft(await stored()).toEqual(previous);
  expect(failed.status).toBe(503);
  expectError(failed.body, 'SMS_UNAVAILABLE');
  await requestCode().expect(202);
  expect(ctx.sms.sent).toHaveLength(2);
});

it('bounds a silent gateway, keeps the code of a late SMS and allows a retry', async () => {
  const send = ctx.sms.send.bind(ctx.sms);
  vi.spyOn(ctx.sms, 'send').mockImplementationOnce(async (message) => {
    await send(message);
    return new Promise<void>(() => {});
  });
  const failed = await requestCode().timeout(6000).expect(503);
  expectError(failed.body, 'SMS_UNAVAILABLE');
  const late = ctx.sms.sent[0]!.text.match(/\d{6}/)![0];
  const verify = (code: string) =>
    ctx.http().post('/v1/auth/code/verify').send({ phone, code, clientType: 'mobile' });
  expect(await stored()).toMatchObject({ attempts: 0, bySms: true });
  await requestCode().expect(202);
  expect(ctx.sms.sent).toHaveLength(2);
  const code = ctx.sms.sent[1]!.text.match(/\d{6}/)![0];
  // Only the newest code works.
  if (late !== code) await verify(late).expect(400);
  await verify(code).expect(200);
}, 10000);

it('uses email for sign-in when the only SMS transport is the development log', async () => {
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  const transport = new LogSmsService();
  vi.spyOn(ctx.sms, 'loginAvailable', 'get').mockReturnValue(transport.loginAvailable);
  vi.spyOn(ctx.sms, 'send').mockImplementationOnce((message) => transport.send(message));
  const result = await requestCode().expect(202);
  expect(result.body.channel).toBe('email');
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/\d{6}/);
  const code = codeFromEmail(ctx, email);
  await ctx.http().post('/v1/auth/code/verify').send({ phone, code }).expect(200);
});

it('fits every supported language into one SMS each, using the account language', async () => {
  const prefixes = {
    pl: 'Kod logowania',
    uk: 'Код входу',
    ru: 'Код входа',
    en: 'Salon app',
    tr: 'Salon uygulaması',
    sq: 'Kodi i hyrjes',
    lt: 'Prisijungimo prie salono',
    de: 'Anmeldecode',
    fr: 'Code de connexion',
    es: 'Código de acceso a la app',
    it: 'Codice di accesso',
    pt: 'Código de acesso à aplicação',
  };
  for (const locale of Object.keys(prefixes) as (keyof typeof prefixes)[]) {
    const number = `+48600200${200 + ctx.sms.sent.length}`;
    await ctx.prisma.user.create({
      data: {
        phone: number,
        email: `${locale}@example.com`,
        locale,
        name: 'Staff',
        passwordHash: 'unused',
      },
    });
    await requestCode(number).expect(202);
    const text = ctx.sms.lastTo(number)!.text;
    expect(text).toContain(prefixes[locale]);
    expect(text).toMatch(/\d{6}/);
    expect(text.length).toBeLessThanOrEqual(70);
  }
});

it('does not send to an unknown international number', async () => {
  await requestCode('+442079460123').expect(202);
  expect(ctx.sms.sent).toHaveLength(0);
  expect(await ctx.prisma.staffLoginCode.count()).toBe(0);
});

it('refuses an invitation in another salon and sends no login SMS for it', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const other = await signUp(ctx, 'other@example.com');
  const salon = await createOrgWithLocation(ctx, other, 'Other salon');
  const number = '+48600200300';
  await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/invitations`)
    .set(owner.auth)
    .send({
      phone: number,
      email: 'new@example.com',
      role: 'staff',
      locationIds: [salon.locationId],
    })
    .expect(404);
  await requestCode(number).expect(202);
  expect(await ctx.prisma.invitation.count()).toBe(0);
  expect(await ctx.prisma.staffLoginCode.count()).toBe(0);
  expect(ctx.sms.sent).toHaveLength(0);
});
