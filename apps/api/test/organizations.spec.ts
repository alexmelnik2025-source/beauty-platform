import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MembershipRole } from '../src/generated/prisma/client';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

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

/** Adds `user` to the organization with a role, limited to the given locations. */
async function addMember(
  orgId: string,
  user: SignedInUser,
  role: MembershipRole,
  locationIds: string[],
): Promise<void> {
  await ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      role,
      locations: { create: locationIds.map((locationId) => ({ locationId })) },
    },
  });
}

describe('organizations', () => {
  it('makes the creator the owner and records it in the audit log', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const res = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: 'Barber Group', nip: '525-000-00-00' })
      .expect(201);
    expect(res.body).toMatchObject({
      name: 'Barber Group',
      nip: '5250000000',
      role: 'owner',
      country: 'PL',
    });

    const list = await ctx.http().get('/v1/organizations').set(owner.auth).expect(200);
    expect(list.body).toHaveLength(1);

    const me = await ctx.http().get('/v1/me').set(owner.auth).expect(200);
    expect(me.body.organizations).toEqual([
      { id: res.body.id, name: 'Barber Group', role: 'owner' },
    ]);

    const audit = await ctx.prisma.auditLog.findMany({ where: { organizationId: res.body.id } });
    expect(audit.map((a) => a.action)).toContain('organization.created');
  });

  it('rejects an invalid NIP', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const res = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: 'Barber Group', nip: '123' })
      .expect(400);
    expectError(res.body, 'VALIDATION_ERROR');
  });
});

describe('locations', () => {
  it('creates a location with defaults and a slug generated from the name', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const org = await ctx.http().post('/v1/organizations').set(owner.auth).send({ name: 'Group' });
    const res = await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201);
    expect(res.body).toMatchObject({
      slug: 'barber-mokotow',
      timezone: 'Europe/Warsaw',
      defaultLocale: 'pl',
      slotStepMinutes: 15,
      minLeadMinutes: 60,
      bookingHorizonDays: 30,
      clientCancelDeadlineMinutes: 120,
      onlineBookingEnabled: false,
      languages: [],
      version: 1,
    });

    const second = await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201);
    expect(second.body.slug).toBe('barber-mokotow-2');
  });

  it('a name taken 20 times still gets a booking link, with a random ending (task 258)', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const org = await ctx.http().post('/v1/organizations').set(owner.auth).send({ name: 'Group' });
    const slugs: string[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await ctx
        .http()
        .post(`/v1/organizations/${org.body.id}/locations`)
        .set(owner.auth)
        .send(LOCATION)
        .expect(201);
      slugs.push(res.body.slug);
    }
    expect(slugs[0]).toBe('barber-mokotow');
    expect(slugs[19]).toBe('barber-mokotow-20');
    expect(slugs[20]).toMatch(/^barber-mokotow-[a-z0-9]{6}$/);
    expect(new Set(slugs).size).toBe(21);
  });

  it('refuses a booking link that is already taken', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId, slug } = await createOrgWithLocation(ctx, owner, 'Group');
    const res = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, slug })
      .expect(409);
    expectError(res.body, 'SLUG_TAKEN');
  });

  it('an old booking link stays with its salon after a rename (task 625)', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Group');
    const location = `/v1/organizations/${orgId}/locations/${locationId}`;
    const rename = async (to: string, expected: number) => {
      const current = await ctx.http().get(location).set(owner.auth).expect(200);
      return ctx
        .http()
        .patch(location)
        .set(owner.auth)
        .send({ version: current.body.version, slug: to })
        .expect(expected);
    };
    await rename('group-new', 200);

    // Another salon cannot take the old link — neither when created nor by a rename.
    const other = await signUp(ctx, 'other@example.com');
    const second = await createOrgWithLocation(ctx, other, 'Other');
    const taken = await ctx
      .http()
      .post(`/v1/organizations/${second.orgId}/locations`)
      .set(other.auth)
      .send({ ...LOCATION, slug })
      .expect(409);
    expectError(taken.body, 'SLUG_TAKEN');
    const otherLocation = `/v1/organizations/${second.orgId}/locations/${second.locationId}`;
    const otherCurrent = await ctx.http().get(otherLocation).set(other.auth).expect(200);
    const renamed = await ctx
      .http()
      .patch(otherLocation)
      .set(other.auth)
      .send({ version: otherCurrent.body.version, slug })
      .expect(409);
    expectError(renamed.body, 'SLUG_TAKEN');

    // The salon itself can go back to it.
    const back = await rename(slug, 200);
    expect(back.body.slug).toBe(slug);
    // ...and then the link it left is kept for it in turn.
    const again = await ctx
      .http()
      .post(`/v1/organizations/${second.orgId}/locations`)
      .set(other.auth)
      .send({ ...LOCATION, slug: 'group-new' })
      .expect(409);
    expectError(again.body, 'SLUG_TAKEN');
  });

  it('rejects an unknown time zone and a bad slot step', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const org = await ctx.http().post('/v1/organizations').set(owner.auth).send({ name: 'Group' });
    const res = await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, timezone: 'Europe/Atlantis', slotStepMinutes: 7 })
      .expect(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['timezone', 'slotStepMinutes']));
  });

  it('updates with the current version and refuses a stale one', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Group');
    const url = `/v1/organizations/${orgId}/locations/${locationId}`;

    const updated = await ctx
      .http()
      .patch(url)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true, ...LEGAL_TEXTS, phone: '+48123456789' })
      .expect(200);
    expect(updated.body).toMatchObject({
      version: 2,
      onlineBookingEnabled: true,
      ...LEGAL_TEXTS,
      phone: '+48123456789',
    });

    const stale = await ctx
      .http()
      .patch(url)
      .set(owner.auth)
      .send({ version: 1, name: 'Old tab' })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');
    const current = await ctx.http().get(url).set(owner.auth).expect(200);
    expect(current.body.name).not.toBe('Old tab');
  });
});

describe('roles inside one organization', () => {
  async function setup() {
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId, locationId: first } = await createOrgWithLocation(ctx, owner, 'Group');
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'Barber Wola' })
      .expect(201);
    return { owner, orgId, first, second: other.body.id as string };
  }

  it('manager sees and edits only assigned locations, cannot create locations or edit the organization', async () => {
    const { orgId, first, second } = await setup();
    const manager = await signUp(ctx, 'manager@example.com');
    await addMember(orgId, manager, 'manager', [first]);

    const list = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations`)
      .set(manager.auth)
      .expect(200);
    expect(list.body.map((l: { id: string }) => l.id)).toEqual([first]);

    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations/${second}`)
      .set(manager.auth)
      .expect(404);
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}/locations/${second}`)
      .set(manager.auth)
      .send({ version: 1, name: 'Hijacked' })
      .expect(404);
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}/locations/${first}`)
      .set(manager.auth)
      .send({ version: 1, name: 'Renamed by manager' })
      .expect(200);

    const create = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(manager.auth)
      .send(LOCATION)
      .expect(403);
    expectError(create.body, 'FORBIDDEN');
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}`)
      .set(manager.auth)
      .send({ name: 'Mine' })
      .expect(403);
  });

  it('staff can view their location but not change it', async () => {
    const { orgId, first } = await setup();
    const staff = await signUp(ctx, 'staff@example.com');
    await addMember(orgId, staff, 'staff', [first]);

    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations/${first}`)
      .set(staff.auth)
      .expect(200);
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}/locations/${first}`)
      .set(staff.auth)
      .send({ version: 1, name: 'Renamed by staff' })
      .expect(403);
  });

  it('an invited (not yet active) member has no access', async () => {
    const { orgId } = await setup();
    const invited = await signUp(ctx, 'invited@example.com');
    await ctx.prisma.membership.create({
      data: { userId: invited.userId, organizationId: orgId, role: 'manager', status: 'invited' },
    });
    await ctx.http().get(`/v1/organizations/${orgId}`).set(invited.auth).expect(404);
  });
});

it.each(['organization', 'location'])(
  'creates one %s for two taps with the same retry key',
  async (kind) => {
    const owner = await signUp(ctx, 'owner@example.com');
    let path = '/v1/organizations';
    if (kind === 'location') {
      const org = await ctx.http().post(path).set(owner.auth).send({ name: 'Group' }).expect(201);
      path += '/' + org.body.id + '/locations';
    }
    const send = (name = 'Studio') =>
      ctx
        .http()
        .post(path)
        .set(owner.auth)
        .set('Idempotency-Key', 'create-studio-1')
        .send(kind === 'location' ? { ...LOCATION, name } : { name });
    const results = await Promise.all([send(), send()]);
    const saved = await send().expect(201);
    for (const result of results) {
      if (result.status === 409) expectError(result.body, 'REQUEST_IN_PROGRESS');
      else {
        expect(result.status).toBe(201);
        expect(result.body).toEqual(saved.body);
      }
    }
    expect((await ctx.http().get(path).set(owner.auth).expect(200)).body).toEqual([saved.body]);
    expect(await ctx.prisma.auditLog.count({ where: { action: kind + '.created' } })).toBe(1);
    await send('Different').expect(422);
  },
);

it.each(['create', 'rename'])(
  'reserves the old link while another salon tries to claim it (%s)',
  async (kind) => {
    const owner = await signUp(ctx, 'owner@example.com');
    const other = await signUp(ctx, 'other@example.com');
    const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Group');
    const second = await createOrgWithLocation(ctx, other, 'Other');
    const path = '/v1/organizations/' + orgId + '/locations/' + locationId;
    const target = '/v1/organizations/' + second.orgId + '/locations';
    const { rename, claim } = await ctx.prisma.$transaction(async (tx) => {
      // Pause the rename after the slug changed, before the transaction commits.
      await tx.$executeRaw`LOCK TABLE audit_log IN SHARE MODE`;
      const rename = ctx
        .http()
        .patch(path)
        .set(owner.auth)
        .send({ version: 1, slug: 'group-new' })
        .then((r) => r.status);
      await vi.waitFor(async () => {
        expect(
          await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND relation = 'audit_log'::regclass`,
        ).toHaveLength(1);
      });
      const request =
        kind === 'create'
          ? ctx
              .http()
              .post(target)
              .set(other.auth)
              .send({ ...LOCATION, slug })
          : ctx
              .http()
              .patch(target + '/' + second.locationId)
              .set(other.auth)
              .send({ version: 1, slug });
      const claim = request.then((r) => r);
      await vi.waitFor(async () => {
        expect(
          await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'`,
        ).not.toHaveLength(0);
      });
      return { rename, claim };
    });
    expect(await rename).toBe(200);
    const result = await claim;
    expect(result.status).toBe(409);
    expectError(result.body, 'SLUG_TAKEN');
    expect(await ctx.prisma.location.count()).toBe(2);
    expect(
      await ctx.prisma.location.findUnique({ where: { id: second.locationId } }),
    ).toMatchObject({ slug: second.slug, version: 1 });
    expect(await ctx.prisma.locationSlugHistory.findUnique({ where: { slug } })).toMatchObject({
      locationId,
    });
  },
);

it('accepts one of two managers editing the same version and leaves another salon untouched', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Group');
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const managers = [
    await signUp(ctx, 'first@example.com'),
    await signUp(ctx, 'second@example.com'),
  ];
  for (const user of managers) await addMember(orgId, user, 'manager', [locationId]);
  const path = '/v1/organizations/' + orgId + '/locations/';
  const edit = (user: SignedInUser, id: string) =>
    ctx
      .http()
      .patch(path + id)
      .set(user.auth)
      .send({ version: 1, name: user.email });
  await edit(owner, other.locationId).expect(404);
  expect(await ctx.prisma.location.findUnique({ where: { id: other.locationId } })).toMatchObject({
    version: 1,
    name: 'Other Centrum',
  });
  const results = await Promise.all(managers.map((user) => edit(user, locationId)));
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
  expect(
    (
      await ctx
        .http()
        .get(path + locationId)
        .set(owner.auth)
        .expect(200)
    ).body,
  ).toMatchObject({
    name: results.find((r) => r.status === 200)!.body.name,
    version: 2,
  });
});
