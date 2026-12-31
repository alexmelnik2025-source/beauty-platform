import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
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

/** J075: what a sign-in code does to an account whose address nobody had confirmed yet. */

const MAREK = 'marek@example.com';
const STRANGER_PASSWORD = 'stranger-chose-this-one';

let ctx: TestContext;
let orgId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = org.orgId;
  // Someone registers an address that is not theirs and never confirms it…
  await ctx
    .http()
    .post('/v1/auth/register')
    .send({ email: MAREK, password: STRANGER_PASSWORD, name: 'Stranger' })
    .expect(202);
  // …and later the salon invites the real person, who signs in with an emailed code.
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/invitations`)
    .set(owner.auth)
    .send({ email: MAREK, role: 'manager', locationIds: [org.locationId] })
    .expect(201);
});

const login = (password: string) =>
  ctx.http().post('/v1/auth/login').send({ email: MAREK, password });

async function signInByCode() {
  await ctx.http().post('/v1/auth/code').send({ email: MAREK, locale: 'pl' }).expect(202);
  return ctx
    .http()
    .post('/v1/auth/code/verify')
    .send({ email: MAREK, code: codeFromEmail(ctx, MAREK) })
    .expect(200);
}

it('does not switch on the password of whoever registered the address before its owner', async () => {
  expectError((await login(STRANGER_PASSWORD).expect(403)).body, 'EMAIL_NOT_VERIFIED');

  const { body } = await signInByCode();
  expect(body.user.emailVerified).toBe(true);
  const profile = await ctx
    .http()
    .get('/v1/me')
    .set({ Authorization: `Bearer ${body.accessToken}` })
    .expect(200);
  expect(profile.body.organizations).toEqual([{ id: orgId, name: 'Barber', role: 'manager' }]);

  expectError((await login(STRANGER_PASSWORD).expect(401)).body, 'INVALID_CREDENTIALS');
});

it('lets the owner of the address set a password, which the next codes keep', async () => {
  await signInByCode();
  await ctx.http().post('/v1/auth/forgot-password').send({ email: MAREK }).expect(202);
  await ctx
    .http()
    .post('/v1/auth/reset-password')
    .send({ token: codeFromEmail(ctx, MAREK), newPassword: PASSWORD })
    .expect(200);
  await login(PASSWORD).expect(200);
  await signInByCode();
  await login(PASSWORD).expect(200);
});
