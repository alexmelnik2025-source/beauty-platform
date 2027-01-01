import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import type { SessionResponse } from '../src/auth/auth.responses';
import type { MemberResponse } from '../src/organizations/team.responses';
import {
  codeFromEmail,
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  PASSWORD,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
const email = 'owner@example.com';
const organizations = '/v1/organizations';

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  await resetState(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

// Use the strict response schemas behind the saved OpenAPI document, including nested objects.
async function response(req: Test, schema: string, status = 200) {
  const { body } = await req.expect(status);
  const result = registeredResponseSchema(schema).safeParse(body);
  expect(result.error?.issues ?? [], schema).toEqual([]);
  return body;
}

async function error(req: Test, status: number, code: string) {
  const { body } = await req.expect(status);
  expect(body).toEqual({
    error: {
      code,
      requestId: expect.any(String),
      message: expect.any(String),
      ...(code === 'VALIDATION_ERROR'
        ? {
            details: expect.arrayContaining([
              { path: expect.any(String), message: expect.any(String) },
            ]),
          }
        : {}),
    },
  });
}

it('keeps web and mobile sign-in, session and recovery responses separate', async () => {
  const post = (route: string, data: object) =>
    ctx
      .http()
      .post('/v1/auth/' + route)
      .send(data);
  const credentials = { email, password: PASSWORD };
  await response(post('register', { ...credentials, name: 'Owner' }), 'Message', 202);
  await response(post('resend-verification', { email }), 'Message', 202);
  await response(post('verify-email', { token: codeFromEmail(ctx, email) }), 'Message');
  const web = await response(post('login', credentials), 'Tokens');
  expect(web).not.toHaveProperty('refreshToken');
  expect(web).not.toHaveProperty('refreshExpiresAt');
  const auth = { Authorization: 'Bearer ' + web.accessToken };
  const me = await response(ctx.http().get('/v1/me').set(auth), 'Me');
  expect(me.organizations).toEqual([]);
  await response(post('code', { email: 'unregistered@example.com' }), 'LoginCodeSent', 202);
  await response(post('code', { email }), 'LoginCodeSent', 202);
  const mobile = await response(
    post('code/verify', {
      email,
      code: codeFromEmail(ctx, email),
      clientType: 'mobile',
      deviceName: 'Phone',
    }),
    'Tokens',
  );
  expect(mobile).toMatchObject({
    refreshToken: expect.any(String),
    refreshExpiresAt: expect.any(String),
  });
  const refreshed = await response(
    post('refresh', { refreshToken: mobile.refreshToken }),
    'Tokens',
  );
  expect(refreshed).toMatchObject({
    refreshToken: expect.any(String),
    refreshExpiresAt: expect.any(String),
  });
  const sessions: SessionResponse[] = await response(
    ctx.http().get('/v1/me/sessions').set(auth),
    'SessionList',
  );
  expect(sessions).toContainEqual(expect.objectContaining({ current: true, deviceName: null }));
  const phone = sessions.find((s) => s.deviceName === 'Phone');
  expect(phone?.current).toBe(false);
  await ctx
    .http()
    .delete('/v1/me/sessions/' + phone?.id)
    .set(auth)
    .expect(204, '');
  await ctx.http().post('/v1/auth/logout').set(auth).expect(204, '');
  await response(post('forgot-password', { email }), 'Message', 202);
  await response(
    post('reset-password', { token: codeFromEmail(ctx, email), newPassword: PASSWORD + '2' }),
    'Message',
  );
});

it('returns field errors for incomplete forms and a distinct error for missing refresh credentials', async () => {
  for (const route of [
    'register',
    'resend-verification',
    'verify-email',
    'login',
    'code',
    'code/verify',
    'forgot-password',
    'reset-password',
  ]) {
    await error(
      ctx
        .http()
        .post('/v1/auth/' + route)
        .send({}),
      400,
      'VALIDATION_ERROR',
    );
  }
  await error(ctx.http().post('/v1/auth/refresh').send({}), 401, 'INVALID_REFRESH_TOKEN');
});

it('returns organizations and locations with and without optional details', async () => {
  const { auth } = await signUp(ctx, email);
  const get = (path: string, schema: string) => response(ctx.http().get(path).set(auth), schema);
  expect(await get(organizations, 'OrganizationList')).toEqual([]);
  expect(await get(organizations + '/location-countries', 'LocationCountries')).toContainEqual(
    expect.objectContaining({ country: 'PL' }),
  );
  const org = await response(
    ctx.http().post(organizations).set(auth).send({ name: 'Salon' }),
    'Organization',
    201,
  );
  expect(org.nip).toBeNull();
  const base = organizations + '/' + org.id;
  expect(await get(base, 'Organization')).toEqual(org);
  const changed = await response(
    ctx.http().patch(base).set(auth).send({ nip: '5250000000' }),
    'Organization',
  );
  expect(changed.nip).toBe('5250000000');
  expect(await get(organizations, 'OrganizationList')).toEqual([changed]);
  expect((await get('/v1/me', 'Me')).organizations).toEqual([
    { id: org.id, name: org.name, role: 'owner' },
  ]);
  const locations = base + '/locations';
  expect(await get(locations, 'LocationList')).toEqual([]);
  const location = await response(
    ctx.http().post(locations).set(auth).send(LOCATION),
    'Location',
    201,
  );
  expect(location).toMatchObject({ phone: null, description: null });
  const path = locations + '/' + location.id;
  // Only the detail and update responses load the optional drink menu.
  expect(await get(path, 'Location')).toEqual({ ...location, drinkMenu: [] });
  const preview = () =>
    response(
      ctx
        .http()
        .post(path + '/notification-preview')
        .set(auth)
        .send({ kind: 'days' }),
      'NotificationPreview',
    );
  await preview();
  await get(path + '/legal-templates', 'LegalTemplates');
  const updated = await response(
    ctx
      .http()
      .patch(path)
      .set(auth)
      .send({ version: location.version, phone: '+48600100200', description: 'Salon' }),
    'Location',
  );
  expect(updated).toMatchObject({ phone: '+48600100200', description: 'Salon' });
  // The drinks and the state of the legal texts come with a single salon only.
  const { drinkMenu, legalReady, ...summary } = updated;
  expect(drinkMenu).toEqual([]);
  expect(legalReady).toBe(false);
  expect(await get(locations, 'LocationList')).toEqual([summary]);
  await preview();
  await get(path + '/legal-templates', 'LegalTemplates');
});

it('checks invitations, public previews, membership and category permissions through the whole team lifecycle', async () => {
  const owner = await signUp(ctx, email);
  const guest = await signUp(ctx, 'guest@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  const base = organizations + '/' + orgId;
  const categories = base + '/staff-categories';
  const invitations = base + '/invitations';
  const members = base + '/members';
  const get = (path: string, schema: string) =>
    response(ctx.http().get(path).set(owner.auth), schema);
  expect(await get(categories, 'StaffCategoryList')).toEqual([]);
  expect(await get(invitations, 'InvitationList')).toEqual([]);
  expect((await get(base + '/permissions', 'PermissionCatalog')).me.role).toBe('owner');
  const category = await response(
    ctx.http().post(categories).set(owner.auth).send({ name: 'Team' }),
    'StaffCategory',
    201,
  );
  expect(category.permissions).toEqual({});
  const categoryPath = categories + '/' + category.id;
  const updated = await response(
    ctx
      .http()
      .patch(categoryPath)
      .set(owner.auth)
      .send({ version: category.version, permissions: { blockOwnTime: true } }),
    'StaffCategory',
  );
  expect(await get(categories, 'StaffCategoryList')).toEqual([updated]);
  const invite = (options: object) =>
    response(
      ctx
        .http()
        .post(invitations)
        .set(owner.auth)
        .send({ email: guest.email, role: 'staff', locationIds: [locationId], ...options }),
      'Invitation',
      201,
    );
  const link = () => {
    const token = ctx.mail.lastTo(guest.email)?.text.match(/\/invite\/(\S+)/)?.[1];
    if (!token) throw new Error('Missing invitation link');
    return '/v1/invitations/' + token;
  };
  const first = await invite({});
  expect(first).toMatchObject({ phone: null, staffCategoryId: null, staffMemberId: null });
  const firstLink = link();
  await ctx
    .http()
    .delete(invitations + '/' + first.id)
    .set(owner.auth)
    .expect(204, '');
  expect((await response(ctx.http().get(firstLink), 'InvitationPreview')).status).toBe('revoked');
  const second = await invite({ phone: '+48600100200', staffCategoryId: category.id });
  expect(second.phone).toBe('+48600100200');
  expect(await get(invitations, 'InvitationList')).toContainEqual(second);
  const pending = link();
  expect(await response(ctx.http().get(pending), 'InvitationPreview')).toMatchObject({
    email: guest.email,
    status: 'pending',
  });
  expect(
    await response(
      ctx
        .http()
        .post(pending + '/accept')
        .set(guest.auth),
      'InvitationAccepted',
    ),
  ).toEqual({ organizationId: orgId, role: 'staff' });
  const team: MemberResponse[] = await get(members, 'MemberList');
  const member = team.find((m) => m.user.id === guest.userId);
  if (!member) throw new Error('Missing accepted member');
  expect(member).toMatchObject({
    staffCategoryId: category.id,
    overrides: {},
    permissions: { blockOwnTime: true },
  });
  const memberPath = members + '/' + member.membershipId;
  const saved = await response(
    ctx
      .http()
      .put(memberPath + '/permissions')
      .set(owner.auth)
      .send({ version: member.version, staffCategoryId: null, overrides: { blockOwnTime: false } }),
    'Member',
  );
  expect(saved).toMatchObject({ staffCategoryId: null, overrides: { blockOwnTime: false } });
  const catalog = await response(
    ctx
      .http()
      .get(base + '/permissions')
      .set(guest.auth),
    'PermissionCatalog',
  );
  expect(catalog.me.permissions.blockOwnTime).toBe(false);
  await ctx.http().delete(categoryPath).set(owner.auth).expect(204, '');
  await ctx.http().delete(memberPath).set(owner.auth).expect(204, '');
});

it('returns the documented error envelope for missing sign-in or an unknown invitation', async () => {
  const org = organizations + '/example';
  const locations = org + '/locations';
  const location = locations + '/example';
  const categories = org + '/staff-categories';
  const member = org + '/members/example';
  const invitations = org + '/invitations';
  const routes = {
    get: [
      '/v1/me',
      '/v1/me/sessions',
      organizations,
      organizations + '/location-countries',
      org,
      locations,
      location,
      location + '/legal-templates',
      org + '/permissions',
      categories,
      org + '/members',
      invitations,
    ],
    post: [
      '/v1/auth/logout',
      organizations,
      locations,
      location + '/notification-preview',
      categories,
      invitations,
      '/v1/invitations/example/accept',
    ],
    patch: [org, location, categories + '/example'],
    put: [member + '/permissions'],
    delete: ['/v1/me/sessions/example', member, categories + '/example', invitations + '/example'],
  };
  for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
    for (const path of routes[method]) await error(ctx.http()[method](path), 401, 'UNAUTHORIZED');
  }
  await error(ctx.http().get('/v1/invitations/example'), 404, 'NOT_FOUND');
});
