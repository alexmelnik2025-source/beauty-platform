import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import type { SessionResponse } from '../src/auth/auth.responses';
import { RateLimiterService } from '../src/common/rate-limiter.service';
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

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen(0, '127.0.0.1');
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
});

async function register(password = PASSWORD) {
  await ctx.http().post('/v1/auth/register').send({ email, password, name: 'Anna' }).expect(202);
  return codeFromEmail(ctx, email);
}

async function confirm(password = PASSWORD) {
  const token = await register(password);
  await ctx.http().post('/v1/auth/verify-email').send({ token }).expect(200);
}

const login = (deviceName: string, clientType = 'mobile') =>
  ctx
    .http()
    .post('/v1/auth/login')
    .send({ email, password: PASSWORD, deviceName, clientType })
    .expect(200);

it.each(['web', 'mobile'])(
  'keeps one renewable session after ten concurrent %s refreshes',
  async (clientType) => {
    await confirm();
    const first = await login('Phone', clientType);
    const refresh = (response: typeof first) => {
      const req = ctx.http().post('/v1/auth/refresh');
      return clientType === 'web'
        ? req.set('Cookie', String(response.headers['set-cookie']).split(';')[0]!).send({})
        : req.send({ refreshToken: response.body.refreshToken });
    };
    const results = await Promise.all(Array.from({ length: 10 }, () => refresh(first)));
    const successes = results.filter((r) => r.status === 200);
    expect(successes).toHaveLength(1);
    for (const other of results.filter((r) => r.status !== 200)) {
      expect(other.status).toBe(401);
      expectError(other.body, 'INVALID_REFRESH_TOKEN');
      // A late response must not erase the new cookie shared by the tabs.
      expect(other.headers['set-cookie']).toBeUndefined();
    }
    expect(await ctx.prisma.session.count({ where: { revokedAt: null } })).toBe(1);
    const next = await refresh(successes[0]!).expect(200);
    // A replay after the response must still revoke the session.
    await refresh(successes[0]!).expect(401);
    await refresh(next).expect(401);
  },
);

it('limits 30 device logins to the ten most recently used sessions of this account', async () => {
  const other = await signUp(ctx, 'other@example.com');
  await confirm();
  const first = await login('Old phone');
  for (let i = 1; i < 20; i++) {
    if (i === 10) ctx.app.get(RateLimiterService).reset(); // next login window
    await login('Phone ' + i);
  }
  ctx.app.get(RateLimiterService).reset();
  const names = Array.from({ length: 10 }, (_, i) => 'Tablet ' + i);
  const tablets = await Promise.all(names.map((name) => login(name)));
  const list = await ctx
    .http()
    .get('/v1/me/sessions')
    .set('Authorization', 'Bearer ' + tablets[0]!.body.accessToken)
    .expect(200);
  expect(list.body.map((s: SessionResponse) => s.deviceName).sort()).toEqual(names);
  await ctx
    .http()
    .post('/v1/auth/refresh')
    .send({ refreshToken: first.body.refreshToken })
    .expect(401);
  const untouched = await ctx.http().get('/v1/me/sessions').set(other.auth).expect(200);
  expect(untouched.body).toHaveLength(1);
}, 20000);

it('keeps whole characters at the user agent and device name boundaries', async () => {
  const { userId } = await signUp(ctx, email);
  const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
  // HTTP headers on Node are Latin-1. Exercise the Unicode value at the service boundary.
  const userAgent = 'a'.repeat(299) + '📱';
  const deviceName = 'b'.repeat(98) + '📱';
  await login(deviceName);
  await ctx.app
    .get(AuthService)
    .issueSession(user, { clientType: 'mobile', deviceName, userAgent: userAgent + 'x' });
  const session = await ctx.prisma.session.findFirstOrThrow({
    where: { userId, deviceName, userAgent: { startsWith: 'a'.repeat(299) } },
  });
  expect(session.userAgent).toBe(userAgent);
});

it('rejects a damaged web session cookie as an invalid session', async () => {
  const result = await ctx
    .http()
    .post('/v1/auth/refresh')
    .set('Cookie', 'bp_refresh=%E0%A4')
    .send({})
    .expect(401);
  expectError(result.body, 'INVALID_REFRESH_TOKEN');
});

it('rejects a 200-character password and signs in with Cyrillic including spaces', async () => {
  await ctx
    .http()
    .post('/v1/auth/register')
    .send({ email, name: 'Anna', password: 'я'.repeat(200) })
    .expect(400);
  const password = '  Длинная фраза  ';
  await confirm(password);
  await ctx.http().post('/v1/auth/login').send({ email, password }).expect(200);
  await ctx.http().post('/v1/auth/login').send({ email, password: password.trim() }).expect(401);
  await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email, password: ' '.repeat(12) })
    .expect(401);
});

it('rejects the link in hour 25 without confirming the account', async () => {
  const token = await register();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.now() + 24.5 * 60 * 60 * 1000);
    const res = await ctx.http().post('/v1/auth/verify-email').send({ token }).expect(400);
    expectError(res.body, 'INVALID_TOKEN');
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { email } })).emailVerifiedAt,
    ).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('denies changes to another salon and removes access immediately with the same token', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const staff = await signUp(ctx, email);
  await createOrgWithLocation(ctx, staff, 'Other');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  const url = `/v1/organizations/${orgId}/locations/${locationId}`;
  const before = await ctx.http().get(url).set(owner.auth).expect(200);
  const edit = () =>
    ctx
      .http()
      .patch(url)
      .set(staff.auth)
      .send({ version: before.body.version, name: 'Changed' })
      .expect(404);
  await edit();
  const member = await ctx.prisma.membership.create({
    data: {
      userId: staff.userId,
      organizationId: orgId,
      role: 'manager',
      locations: { create: { locationId } },
    },
  });
  await ctx.http().get(url).set(staff.auth).expect(200);
  await ctx
    .http()
    .delete(`/v1/organizations/${orgId}/members/${member.id}`)
    .set(owner.auth)
    .expect(204);
  await ctx.http().get(url).set(staff.auth).expect(404);
  await edit();
  const after = await ctx.http().get(url).set(owner.auth).expect(200);
  expect(after.body).toEqual(before.body);
});
