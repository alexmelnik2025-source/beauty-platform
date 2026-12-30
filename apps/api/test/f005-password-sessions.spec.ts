import { afterAll, beforeAll, expect, it } from 'vitest';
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

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});

afterAll(async () => {
  await ctx.app.close();
});

it('keeps both devices signed in until a valid reset and signs out only that owner', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const other = await signUp(ctx, 'other@example.com');
  const salon = await createOrgWithLocation(ctx, other, 'Other salon');
  const { email } = owner;
  const login = (password: string) =>
    ctx.http().post('/v1/auth/login').send({ email, password, clientType: 'mobile' });
  await login(PASSWORD).expect(200);

  const active = () =>
    ctx.prisma.session.count({ where: { userId: owner.userId, revokedAt: null } });
  await ctx.http().post('/v1/auth/forgot-password').send({ email }).expect(202);
  const token = codeFromEmail(ctx, email);
  const reset = (newPassword: string) =>
    ctx.http().post('/v1/auth/reset-password').send({ token, newPassword });
  const valid = 'a'.repeat(127) + 'b';
  const tooLong = valid + 'c';
  const rejected = await reset(tooLong).expect(400);
  expectError(rejected.body, 'VALIDATION_ERROR');
  expect(await active()).toBe(2);

  await reset(valid).expect(200);
  expect(await active()).toBe(0);
  const invalidLogin = await login(tooLong).expect(400);
  expectError(invalidLogin.body, 'VALIDATION_ERROR');
  const signedIn = await login(valid).expect(200);
  expect(signedIn.body.user.id).toBe(owner.userId);
  expect(await active()).toBe(1);

  const path = '/v1/organizations/' + salon.orgId;
  await ctx
    .http()
    .get(path)
    .set('Authorization', 'Bearer ' + signedIn.body.accessToken)
    .expect(404);
  const unchanged = await ctx.http().get(path).set(other.auth).expect(200);
  expect(unchanged.body.name).toBe('Other salon');
});
