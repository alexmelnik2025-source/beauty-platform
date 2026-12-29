import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PasswordService } from '../src/auth/password.service';
import { AuditService } from '../src/common/audit.service';
import {
  codeFromEmail,
  createOrgWithLocation,
  createTestApp,
  expectError,
  PASSWORD,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
const email = 'staff@example.com';
const newPassword = 'another-long-password';

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(() => resetState(ctx));
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(() => ctx.app.close());

async function resetLink() {
  await ctx.http().post('/v1/auth/forgot-password').send({ email }).expect(202);
  return codeFromEmail(ctx, email);
}

const reset = (token: string, password = newPassword) =>
  ctx.http().post('/v1/auth/reset-password').send({ token, newPassword: password });

async function webLogin(address = email) {
  const response = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email: address, password: PASSWORD })
    .expect(200);
  return {
    auth: { Authorization: `Bearer ${response.body.accessToken}` },
    cookie: String(response.headers['set-cookie']).split(';')[0]!,
  };
}

const renew = (cookie: string) =>
  ctx.http().post('/v1/auth/refresh').set('Cookie', cookie).send({});

it.each(['hash', 'audit'])(
  'keeps the link, password and sessions intact on %s failure',
  async (step) => {
    const staff = await signUp(ctx, email);
    const token = await resetLink();
    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
    if (step === 'hash') {
      vi.spyOn(ctx.app.get(PasswordService), 'hash').mockRejectedValueOnce(
        new Error('hash failed'),
      );
    } else {
      vi.spyOn(ctx.app.get(AuditService), 'record').mockRejectedValueOnce(
        new Error('audit failed'),
      );
    }
    await reset(token).expect(500);
    expect(await ctx.prisma.user.findUnique({ where: { email } })).toEqual(before);
    expect(
      await ctx.prisma.session.count({ where: { userId: staff.userId, revokedAt: null } }),
    ).toBe(1);
    expect(
      await ctx.prisma.emailToken.count({
        where: { userId: staff.userId, type: 'reset_password', usedAt: null },
      }),
    ).toBe(1);
    await reset(token).expect(200);
    await reset(token).expect(400);
  },
);

it('commits one concurrent reset and signs out only that account on all devices', async () => {
  const staff = await signUp(ctx, email);
  const web = await webLogin();
  const phone = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email, password: PASSWORD, clientType: 'mobile' })
    .expect(200);
  const other = await signUp(ctx, 'other@example.com');
  const otherWeb = await webLogin(other.email);
  const token = await resetLink();

  const passwords = [newPassword, 'different-new-password'];
  const results = await Promise.all(passwords.map((password) => reset(token, password)));
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  expectError(results.find((r) => r.status === 400)!.body, 'INVALID_TOKEN');
  expect(
    await ctx.prisma.auditLog.count({
      where: { actorUserId: staff.userId, action: 'user.password_reset' },
    }),
  ).toBe(1);
  expect(await ctx.prisma.session.count({ where: { userId: staff.userId, revokedAt: null } })).toBe(
    0,
  );
  await renew(web.cookie).expect(401);
  await ctx
    .http()
    .post('/v1/auth/refresh')
    .send({ refreshToken: phone.body.refreshToken })
    .expect(401);
  await renew(otherWeb.cookie).expect(200);
  await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email, password: passwords[results.findIndex((r) => r.status === 200)] })
    .expect(200);
});

it('clears the matching cookie on logout and keeps another device signed in', async () => {
  const staff = await signUp(ctx, email);
  const web = await webLogin();
  const response = await ctx
    .http()
    .post('/v1/auth/logout')
    .set(web.auth)
    .set('Cookie', web.cookie)
    .expect(204);
  expect(String(response.headers['set-cookie'])).toContain('bp_refresh=;');
  await renew(web.cookie).expect(401);
  const sessions = await ctx.http().get('/v1/me/sessions').set(staff.auth).expect(200);
  expect(sessions.body).toEqual([expect.objectContaining({ current: true })]);
});

it('logout in an older tab preserves the current browser session of another salon', async () => {
  const staff = await signUp(ctx, email);
  await createOrgWithLocation(ctx, staff, 'First');
  const first = await webLogin();
  const other = await signUp(ctx, 'other@example.com');
  const { orgId } = await createOrgWithLocation(ctx, other, 'Second');
  const second = await webLogin(other.email);
  const sessions = await ctx.http().get('/v1/me/sessions').set(second.auth).expect(200);
  const id = sessions.body.find((s: { current: boolean }) => s.current).id;
  await ctx.http().delete(`/v1/me/sessions/${id}`).set(first.auth).expect(404);
  await ctx.http().get(`/v1/organizations/${orgId}/locations`).set(first.auth).expect(404);

  const response = await ctx
    .http()
    .post('/v1/auth/logout')
    .set(first.auth)
    .set('Cookie', second.cookie)
    .expect(204);
  expect(response.headers['set-cookie']).toBeUndefined();
  await renew(first.cookie).expect(401);
  await renew(second.cookie).expect(200);
});

it('uses the account language or the requested language without disclosing registration', async () => {
  await ctx
    .http()
    .post('/v1/auth/register')
    .send({ email, password: PASSWORD, name: 'Anna', locale: 'tr' })
    .expect(202);
  const forgot = (address: string, locale?: string) =>
    ctx.http().post('/v1/auth/forgot-password').send({ email: address, locale }).expect(202);
  const known = await forgot(email);
  expect(ctx.mail.lastTo(email)).toMatchObject({
    lang: 'tr',
    subject: 'Şifre sıfırlama',
    text: expect.stringContaining('/tr/reset-password?token='),
  });
  await forgot(email, 'sq');
  expect(ctx.mail.lastTo(email)).toMatchObject({
    lang: 'sq',
    subject: 'Rivendosja e fjalëkalimit',
    text: expect.stringContaining('/sq/reset-password?token='),
  });
  const unknown = await forgot('absent@example.com');
  expect(unknown.body).toEqual(known.body);
  expect(ctx.mail.lastTo('absent@example.com')).toBeUndefined();
});
