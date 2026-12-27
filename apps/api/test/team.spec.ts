import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_DEVICES, PushService } from '../src/push/push.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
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

const TZ = 'Europe/Warsaw';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
let day: string;

const at = (hh: number): string => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();
const invitations = () => `/v1/organizations/${orgId}/invitations`;

/** The invitation token from the last email sent to `email`. */
function inviteToken(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\/invite\/(\S+)/);
  if (!match?.[1]) throw new Error(`no invitation sent to ${email}`);
  return match[1];
}

const invite = (body: object, auth = owner.auth) =>
  ctx.http().post(invitations()).set(auth).send(body);

/** Invites `email` as staff for `staffMemberId`, signs them up and accepts. */
async function joinAsStaff(email: string, staffMemberId: string): Promise<SignedInUser> {
  await invite({ email, role: 'staff', locationIds: [locationId], staffMemberId }).expect(201);
  const token = inviteToken(email);
  const user = await signUp(ctx, email, email.split('@')[0]);
  await ctx.http().post(`/v1/invitations/${token}/accept`).set(user.auth).expect(200);
  return user;
}

const feed = (user: SignedInUser) =>
  ctx.http().get('/v1/me/notifications').set(user.auth).expect(200);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const ids: string[] = [];
  for (const name of ['Kasia', 'Ola']) {
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: name, serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${staff.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    ids.push(staff.body.id);
  }
  [kasiaId, olaId] = ids as [string, string];
  day = addDays(localToday(Date.now(), TZ), 3);
});

describe('a new specialist', () => {
  it("speaks the salon's language unless the owner says otherwise (QA 30.11, B14)", async () => {
    // Made in beforeEach without languages, in a salon whose default locale is Polish.
    const kasia = await ctx.http().get(`${base}/staff/${kasiaId}`).set(owner.auth).expect(200);
    expect(kasia.body.languages).toEqual(['pl']);
    const none = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ewa', languages: [] })
      .expect(201);
    expect(none.body.languages).toEqual([]);
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: loc.body.version, defaultLocale: 'en' })
      .expect(200);
    const tom = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Tom' })
      .expect(201);
    expect(tom.body.languages).toEqual(['en']);
    // Only on create: editing a profile keeps what it has.
    const edited = await ctx
      .http()
      .patch(`${base}/staff/${none.body.id}`)
      .set(owner.auth)
      .send({ version: none.body.version, bio: 'Koloryzacja' })
      .expect(200);
    expect(edited.body.languages).toEqual([]);
    // Turkish is not a language the booking page lists: nothing is ticked.
    const loc2 = await ctx.http().get(base).set(owner.auth).expect(200);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: loc2.body.version, defaultLocale: 'tr' })
      .expect(200);
    const ali = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ali' })
      .expect(201);
    expect(ali.body.languages).toEqual([]);
  });
});

describe('inviting staff and managers', () => {
  it('languages in the invitation; the staff member edits only their own (task 81)', async () => {
    await invite({
      email: 'kasia@example.com',
      role: 'staff',
      locationIds: [locationId],
      staffMemberId: kasiaId,
      languages: ['pl', 'en'],
    }).expect(201);
    const kasiaProfile = await ctx
      .http()
      .get(`${base}/staff/${kasiaId}`)
      .set(owner.auth)
      .expect(200);
    expect(kasiaProfile.body.languages).toEqual(['pl', 'en']);
    // Languages belong to a staff profile.
    await invite({
      email: 'x@example.com',
      role: 'staff',
      locationIds: [locationId],
      languages: ['pl'],
    }).expect(400);

    const token = inviteToken('kasia@example.com');
    const kasia = await signUp(ctx, 'kasia@example.com', 'kasia');
    await ctx.http().post(`/v1/invitations/${token}/accept`).set(kasia.auth).expect(200);

    const own = await ctx
      .http()
      .put(`${base}/staff/${kasiaId}/languages`)
      .set(kasia.auth)
      .send({ languages: ['pl', 'uk', 'en'] })
      .expect(200);
    expect(own.body.languages).toEqual(['pl', 'uk', 'en']);
    // Not someone else's profile.
    await ctx
      .http()
      .put(`${base}/staff/${olaId}/languages`)
      .set(kasia.auth)
      .send({ languages: ['ru'] })
      .expect(403);
    // The owner may change anyone's; unknown languages are refused.
    await ctx
      .http()
      .put(`${base}/staff/${olaId}/languages`)
      .set(owner.auth)
      .send({ languages: ['ru'] })
      .expect(200);
    await ctx
      .http()
      .put(`${base}/staff/${olaId}/languages`)
      .set(owner.auth)
      .send({ languages: ['xx'] })
      .expect(400);
    // Shown on the booking page under the staff member.
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    const shown = page.body.staff.find((s: { id: string }) => s.id === kasiaId);
    expect(shown.languages).toEqual(['pl', 'uk', 'en']);
  });

  it('a staff member joins by link and gets the calendar profile and category', async () => {
    const category = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/staff-categories`)
      .set(owner.auth)
      .send({ name: 'Senior', permissions: { viewClientContacts: true } })
      .expect(201);
    const sent = await invite({
      email: 'Kasia@Example.com',
      role: 'staff',
      locationIds: [locationId],
      staffMemberId: kasiaId,
      staffCategoryId: category.body.id,
      locale: 'uk',
    }).expect(201);
    expect(sent.body).toMatchObject({ email: 'kasia@example.com', status: 'pending' });
    expect(ctx.mail.lastTo('kasia@example.com')?.subject).toContain('Запрошення');

    const token = inviteToken('kasia@example.com');
    const preview = await ctx.http().get(`/v1/invitations/${token}`).expect(200);
    expect(preview.body).toMatchObject({ organizationName: 'Barber', role: 'staff' });

    const kasia = await signUp(ctx, 'kasia@example.com', 'Kasia');
    const joined = await ctx
      .http()
      .post(`/v1/invitations/${token}/accept`)
      .set(kasia.auth)
      .expect(200);
    expect(joined.body).toEqual({ organizationId: orgId, role: 'staff' });

    const staff = await ctx.prisma.staffMember.findUniqueOrThrow({ where: { id: kasiaId } });
    expect(staff.userId).toBe(kasia.userId);
    const members = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/members`)
      .set(owner.auth)
      .expect(200);
    const member = members.body.find((m: { user: { id: string } }) => m.user.id === kasia.userId);
    expect(member).toMatchObject({ role: 'staff', staffCategoryId: category.body.id });
    expect(member.permissions.viewClientContacts).toBe(true);

    // The link works once.
    expectError(
      (await ctx.http().post(`/v1/invitations/${token}/accept`).set(kasia.auth).expect(410)).body,
      'INVITATION_EXPIRED',
    );
  });

  it('only the invited, verified email can accept', async () => {
    await invite({ email: 'kasia@example.com', role: 'staff', locationIds: [locationId] }).expect(
      201,
    );
    const stranger = await signUp(ctx, 'stranger@example.com');
    const res = await ctx
      .http()
      .post(`/v1/invitations/${inviteToken('kasia@example.com')}/accept`)
      .set(stranger.auth)
      .expect(403);
    expectError(res.body, 'EMAIL_MISMATCH');
    await ctx
      .http()
      .post(`/v1/invitations/${inviteToken('kasia@example.com')}/accept`)
      .expect(401);
  });

  it('inviting again or cancelling makes the old link stop working', async () => {
    const body = { email: 'kasia@example.com', role: 'staff', locationIds: [locationId] };
    await invite(body).expect(201);
    const first = inviteToken('kasia@example.com');
    const second = await invite(body).expect(201);
    const secondToken = inviteToken('kasia@example.com');
    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.http().post(`/v1/invitations/${first}/accept`).set(kasia.auth).expect(410);

    await ctx.http().delete(`${invitations()}/${second.body.id}`).set(owner.auth).expect(204);
    await ctx.http().post(`/v1/invitations/${secondToken}/accept`).set(kasia.auth).expect(410);
    expect((await ctx.http().get(invitations()).set(owner.auth).expect(200)).body).toHaveLength(0);
  });

  it('parallel resends leave a single valid invitation for this address', async () => {
    const body = { email: 'kasia@example.com', role: 'staff', locationIds: [locationId] };
    await invite(body).expect(201);
    await Promise.all(Array.from({ length: 4 }, () => invite(body).expect(201)));
    const pending = await ctx.prisma.invitation.count({
      where: { organizationId: orgId, email: body.email, acceptedAt: null, revokedAt: null },
    });
    expect(pending).toBe(1);
  });

  it('only one concurrent acceptance succeeds and the owner cannot revoke it afterwards', async () => {
    const email = 'kasia@example.com';
    const sent = await invite({ email, role: 'staff', locationIds: [locationId] }).expect(201);
    const url = `/v1/invitations/${inviteToken(email)}/accept`;
    const kasia = await signUp(ctx, email);
    const results = await Promise.all([
      ctx.http().post(url).set(kasia.auth),
      ctx.http().post(url).set(kasia.auth),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);

    const revoke = await ctx.http().delete(`${invitations()}/${sent.body.id}`).set(owner.auth);
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'invitation.revoked', entityId: sent.body.id },
      }),
    ).toBe(0);
    expect(revoke.status).toBe(410);
    await ctx.http().get(base).set(kasia.auth).expect(200);
  });

  async function managerOfFirstLocation() {
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'Wola' })
      .expect(201);
    return { manager, otherId: other.body.id as string };
  }

  it('checks team actions by role and hides the other organization for every role', async () => {
    const { manager } = await managerOfFirstLocation();
    const specialist = await joinAsStaff('kasia@example.com', kasiaId);
    const reception = await joinAsStaff('ola@example.com', olaId);
    await ctx.prisma.membership.updateMany({
      where: { userId: reception.userId, organizationId: orgId },
      data: { staffAccess: 'reception' },
    });
    const otherOwner = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
    const ownUrl = `/v1/organizations/${orgId}`;
    const otherUrl = `/v1/organizations/${other.orgId}`;
    for (const [user, access, listTeam, createCategory] of [
      [owner, 'owner', 200, 201],
      [manager, 'manager', 200, 403],
      [reception, 'reception', 403, 403],
      [specialist, 'specialist', 403, 403],
    ] as const) {
      const catalog = await ctx.http().get(`${ownUrl}/permissions`).set(user.auth).expect(200);
      expect(catalog.body.me.access).toBe(access);
      await ctx.http().get(`${ownUrl}/members`).set(user.auth).expect(listTeam);
      await ctx.http().get(`${otherUrl}/members`).set(user.auth).expect(404);
      const create = (url: string) =>
        ctx.http().post(`${url}/staff-categories`).set(user.auth).send({ name: access });
      await create(ownUrl).expect(createCategory);
      await create(otherUrl).expect(404);
    }
    expect(await ctx.prisma.staffCategory.count({ where: { organizationId: other.orgId } })).toBe(
      0,
    );
  });

  it('resending cannot replace an invitation the manager cannot revoke', async () => {
    const { manager, otherId } = await managerOfFirstLocation();
    for (const body of [
      { email: 'boss@example.com', role: 'manager', locationIds: [locationId] },
      { email: 'both@example.com', role: 'staff', locationIds: [locationId, otherId] },
    ]) {
      const sent = await invite(body).expect(201);
      await invite(
        { email: body.email, role: 'staff', locationIds: [locationId] },
        manager.auth,
      ).expect(403);
      const rows = await ctx.prisma.invitation.findMany({ where: { email: body.email } });
      expect(rows).toMatchObject([{ id: sent.body.id, revokedAt: null }]);
    }
  });

  it('a manager cannot grant reception access in a second location through a shared member', async () => {
    const { manager, otherId } = await managerOfFirstLocation();
    const email = 'both@example.com';
    await invite({ email, role: 'staff', locationIds: [locationId, otherId] }).expect(201);
    const token = inviteToken(email);
    const user = await signUp(ctx, email);
    await ctx.http().post(`/v1/invitations/${token}/accept`).set(user.auth).expect(200);
    const member = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: user.userId, organizationId: orgId },
    });
    const other = `/v1/organizations/${orgId}/locations/${otherId}`;
    await ctx.http().get(other).set(user.auth).expect(200);
    await ctx.http().get(other).set(manager.auth).expect(404);
    const url = `/v1/organizations/${orgId}/members/${member.id}/permissions`;
    const body = { version: member.version, staffCategoryId: null, access: 'reception' };
    await ctx.http().put(url).set(user.auth).send(body).expect(403);
    await ctx.http().put(url).set(manager.auth).send(body).expect(403);
    const updated = await ctx.http().put(url).set(owner.auth).send(body).expect(200);
    expect(updated.body.access).toBe('reception');
  });

  it('an expired link is refused', async () => {
    await invite({ email: 'kasia@example.com', role: 'staff', locationIds: [locationId] }).expect(
      201,
    );
    const token = inviteToken('kasia@example.com');
    await ctx.prisma.invitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.http().post(`/v1/invitations/${token}/accept`).set(kasia.auth).expect(410);
  });

  it('managers invite staff to their own locations only; staff cannot invite', async () => {
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ name: 'Wola', addressLine: 'ul. Wolska 1', city: 'Warszawa', postalCode: '01-001' })
      .expect(201);
    await invite({ email: 'boss@example.com', role: 'manager', locationIds: [locationId] }).expect(
      201,
    );
    const bossToken = inviteToken('boss@example.com');
    const manager = await signUp(ctx, 'boss@example.com');
    await ctx.http().post(`/v1/invitations/${bossToken}/accept`).set(manager.auth).expect(200);

    await invite(
      { email: 's1@example.com', role: 'staff', locationIds: [locationId] },
      manager.auth,
    ).expect(201);
    await invite(
      { email: 's2@example.com', role: 'staff', locationIds: [other.body.id] },
      manager.auth,
    ).expect(403);
    await invite(
      { email: 's3@example.com', role: 'manager', locationIds: [locationId] },
      manager.auth,
    ).expect(403);

    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    await invite(
      { email: 's4@example.com', role: 'staff', locationIds: [locationId] },
      kasia.auth,
    ).expect(403);
  });

  it('managers see and cancel only the invitations they could send (task 619)', async () => {
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ name: 'Wola', addressLine: 'ul. Wolska 1', city: 'Warszawa', postalCode: '01-001' })
      .expect(201);
    await invite({ email: 'boss@example.com', role: 'manager', locationIds: [locationId] }).expect(
      201,
    );
    const bossToken = inviteToken('boss@example.com');
    const manager = await signUp(ctx, 'boss@example.com');
    await ctx.http().post(`/v1/invitations/${bossToken}/accept`).set(manager.auth).expect(200);

    // The owner invites a second manager and a staff member of both locations.
    const deputy = await invite({
      email: 'deputy@example.com',
      role: 'manager',
      locationIds: [locationId],
    }).expect(201);
    const both = await invite({
      email: 'both@example.com',
      role: 'staff',
      locationIds: [locationId, other.body.id],
    }).expect(201);
    const own = await invite(
      { email: 's1@example.com', role: 'staff', locationIds: [locationId] },
      manager.auth,
    ).expect(201);

    const list = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/invitations`)
      .set(manager.auth)
      .expect(200);
    expect(list.body.map((i: { email: string }) => i.email)).toEqual(['s1@example.com']);

    for (const id of [deputy.body.id, both.body.id]) {
      await ctx
        .http()
        .delete(`/v1/organizations/${orgId}/invitations/${id}`)
        .set(manager.auth)
        .expect(403);
    }
    expect(
      await ctx.prisma.invitation.count({
        where: { id: { in: [deputy.body.id, both.body.id] }, revokedAt: null },
      }),
    ).toBe(2);
    await ctx
      .http()
      .delete(`/v1/organizations/${orgId}/invitations/${own.body.id}`)
      .set(manager.auth)
      .expect(204);
  });

  it('someone already in the team cannot be invited; an owner invite is not possible', async () => {
    expectError(
      (
        await invite({
          email: 'owner@example.com',
          role: 'staff',
          locationIds: [locationId],
        }).expect(409)
      ).body,
      'ALREADY_MEMBER',
    );
    await invite({ email: 'x@example.com', role: 'owner', locationIds: [locationId] }).expect(400);
  });

  it('removing a member ends their access at once; the calendar profile stays', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(kasia.auth)
      .expect(200);
    const members = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/members`)
      .set(owner.auth)
      .expect(200);
    const kasiaMember = members.body.find(
      (m: { user: { id: string } }) => m.user.id === kasia.userId,
    );
    const ownerMember = members.body.find((m: { role: string }) => m.role === 'owner');

    await ctx
      .http()
      .delete(`/v1/organizations/${orgId}/members/${kasiaMember.membershipId}`)
      .set(owner.auth)
      .expect(204);
    await ctx
      .http()
      .get(`${base}/appointments`)
      .query({ from: day, to: day })
      .set(kasia.auth)
      .expect(404);
    const staff = await ctx.prisma.staffMember.findUniqueOrThrow({ where: { id: kasiaId } });
    expect(staff).toMatchObject({ userId: null, displayName: 'Kasia' });

    expectError(
      (
        await ctx
          .http()
          .delete(`/v1/organizations/${orgId}/members/${ownerMember.membershipId}`)
          .set(owner.auth)
          .expect(400)
      ).body,
      'CANNOT_REMOVE_OWNER',
    );
  });
});

describe('notification feed', () => {
  async function bookOnline(staffId: string, hh: number): Promise<string> {
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    if (!loc.body.onlineBookingEnabled) {
      await ctx
        .http()
        .patch(base)
        .set(owner.auth)
        .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
        .expect(200);
    }
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: at(hh) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/code`)
      .send({
        holdToken: hold.body.holdToken,
        name: 'Anna Kowalska',
        phone: '+48600100200',
        email: 'anna@example.com',
        acceptTerms: true,
      })
      .expect(202);
    const code = ctx.mail.lastTo('anna@example.com')!.text.match(/\b(\d{6})\b/)![1];
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
      .send({ holdToken: hold.body.holdToken, code })
      .expect(200);
    return hold.body.holdId;
  }

  it('an online booking reaches the staff member and the owner, without client contacts', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    const appointmentId = await bookOnline(kasiaId, 10);

    for (const user of [kasia, owner]) {
      const items = (await feed(user)).body;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        type: 'appointment.booked',
        appointmentId,
        read: false,
        data: { time: '10:00', serviceName: 'Strzyżenie', staffName: 'Kasia', by: 'client' },
      });
      expect(JSON.stringify(items[0])).not.toContain('600100200');
      expect(JSON.stringify(items[0])).not.toContain('anna@example.com');
    }
    const count = await ctx
      .http()
      .get('/v1/me/notifications/unread-count')
      .set(kasia.auth)
      .expect(200);
    expect(count.body).toEqual({ unread: 1 });
  });

  it('a change by the salon notifies the staff member, not the person who made it', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    const ola = await joinAsStaff('ola@example.com', olaId);
    const created = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId: kasiaId,
        start: at(11),
        customer: { name: 'Jan', phone: '+48600000001' },
      })
      .expect(201);
    expect((await feed(owner)).body).toHaveLength(0);
    expect((await feed(kasia)).body.map((n: { type: string }) => n.type)).toEqual([
      'appointment.created',
    ]);

    // Moving to Ola tells both the previous and the new staff member.
    await ctx
      .http()
      .post(`${base}/appointments/${created.body.id}/reschedule`)
      .set(owner.auth)
      .send({ version: created.body.version, start: at(14), staffId: olaId })
      .expect(200);
    expect((await feed(kasia)).body.map((n: { type: string }) => n.type)).toEqual([
      'appointment.rescheduled',
      'appointment.created',
    ]);
    expect((await feed(ola)).body.map((n: { type: string }) => n.type)).toEqual([
      'appointment.rescheduled',
    ]);
    expect((await feed(owner)).body).toHaveLength(0);
  });

  it('marking as read: own notifications only', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    await bookOnline(kasiaId, 10);
    await bookOnline(kasiaId, 12);
    const items = (await feed(kasia)).body;
    expect(items).toHaveLength(2);

    // The owner cannot mark Kasia's notifications.
    const foreign = await ctx
      .http()
      .post('/v1/me/notifications/read')
      .set(owner.auth)
      .send({ ids: [items[0].id] })
      .expect(200);
    expect(foreign.body).toEqual({ updated: 0 });

    await ctx
      .http()
      .post('/v1/me/notifications/read')
      .set(kasia.auth)
      .send({ ids: [items[0].id] })
      .expect(200);
    const unread = await ctx
      .http()
      .get('/v1/me/notifications')
      .query({ unreadOnly: 'true' })
      .set(kasia.auth)
      .expect(200);
    expect(unread.body.map((n: { id: string }) => n.id)).toEqual([items[1].id]);

    const all = await ctx
      .http()
      .post('/v1/me/notifications/read')
      .set(kasia.auth)
      .send({ all: true })
      .expect(200);
    expect(all.body).toEqual({ updated: 1 });
  });

  it('after leaving the team, its notifications are no longer shown', async () => {
    const kasia = await joinAsStaff('kasia@example.com', kasiaId);
    await bookOnline(kasiaId, 10);
    expect((await feed(kasia)).body).toHaveLength(1);
    await ctx.prisma.membership.deleteMany({ where: { userId: kasia.userId } });
    expect((await feed(kasia)).body).toHaveLength(0);
  });

  describe('push messages to installed apps', () => {
    const KEYS = { p256dh: 'BPublicKeyOfTheDevice_123', auth: 'AuthSecret_456' };
    const device = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
    const subscribe = (user: SignedInUser, endpoint: string) =>
      ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(user.auth)
        .send({ endpoint, keys: KEYS })
        .expect(204);
    const deliver = () => ctx.app.get(PushService).deliver();

    it("the staff member's phone gets the online booking, without client contacts", async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      const key = await ctx
        .http()
        .get('/v1/me/push-subscriptions/public-key')
        .set(kasia.auth)
        .expect(200);
      expect(key.body.publicKey).toEqual(expect.any(String));
      await subscribe(kasia, device('kasia-phone'));

      await bookOnline(kasiaId, 10);
      await deliver();

      expect(ctx.push.sent).toHaveLength(1);
      const message = ctx.push.sent[0]!;
      expect(message).toMatchObject({
        endpoint: device('kasia-phone'),
        title: 'Nowa rezerwacja online',
        url: `/pl/app/calendar?date=${day}`,
      });
      expect(message.body).toContain('10:00');
      expect(message.body).toContain('Strzyżenie');
      // A locked screen: the first name, never the surname.
      expect(message.body).toContain(' · Anna · ');
      expect(JSON.stringify(message)).not.toContain('Kowalska');
      expect(JSON.stringify(message)).not.toContain('600100200');
      expect(JSON.stringify(message)).not.toContain('anna@example.com');

      // Pushed once: the next cycle sends nothing; the owner has no device for push.
      await deliver();
      expect(ctx.push.sent).toHaveLength(1);
    });

    it('a device that unsubscribed is forgotten; a temporary failure is retried', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      await subscribe(kasia, device('old-phone'));
      await subscribe(kasia, device('laptop'));
      ctx.push.gone.add(device('old-phone'));
      ctx.push.failing.add(device('laptop'));

      await bookOnline(kasiaId, 10);
      await deliver();
      expect(ctx.push.sent).toHaveLength(0);
      const left = await ctx.prisma.pushSubscription.findMany({ where: { userId: kasia.userId } });
      expect(left.map((s) => s.endpoint)).toEqual([device('laptop')]);

      ctx.push.failing.clear();
      await deliver();
      expect(ctx.push.sent.map((m) => m.endpoint)).toEqual([device('laptop')]);
    });

    it('a retry goes only to the device that failed, not again to the others (task 620)', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      await subscribe(kasia, device('phone'));
      await subscribe(kasia, device('laptop'));
      ctx.push.failing.add(device('laptop'));

      await bookOnline(kasiaId, 10);
      await deliver();
      expect(ctx.push.sent.map((m) => m.endpoint)).toEqual([device('phone')]);

      ctx.push.failing.clear();
      await deliver();
      await deliver();
      expect(ctx.push.sent.map((m) => m.endpoint).sort()).toEqual(
        [device('laptop'), device('phone')].sort(),
      );
      const [row] = await ctx.prisma.notification.findMany({ where: { userId: kasia.userId } });
      expect(row?.pushedAt).not.toBeNull();
    });

    it('stops after five failures and still sends the next booking to that device', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      await subscribe(kasia, device('laptop'));
      ctx.push.failing.add(device('laptop'));
      await bookOnline(kasiaId, 10);
      for (let i = 0; i < 5; i += 1) expect(await deliver()).toBe(1);
      const row = await ctx.prisma.notification.findFirstOrThrow({
        where: { userId: kasia.userId },
      });
      expect(row).toMatchObject({ pushAttempts: 5, pushedAt: null, pushLockedUntil: null });
      ctx.push.failing.clear();
      await bookOnline(kasiaId, 12);
      expect(await deliver()).toBe(1);
      expect(ctx.push.sent.map((m) => m.body)).toEqual([expect.stringContaining('12:00')]);
      expect(await deliver()).toBe(0);
      expect(await ctx.prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).toEqual(
        row,
      );
    });

    it('only https push addresses; a device is removed only by its owner', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      const bad = await ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(kasia.auth)
        .send({ endpoint: 'http://push.example.com/x', keys: KEYS })
        .expect(400);
      expectError(bad.body, 'VALIDATION_ERROR');
      await subscribe(kasia, device('kasia-phone'));

      await ctx
        .http()
        .post('/v1/me/push-subscriptions/remove')
        .set(owner.auth)
        .send({ endpoint: device('kasia-phone') })
        .expect(204);
      expect(await ctx.prisma.pushSubscription.count()).toBe(1);

      await ctx
        .http()
        .post('/v1/me/push-subscriptions/remove')
        .set(kasia.auth)
        .send({ endpoint: device('kasia-phone') })
        .expect(204);
      expect(await ctx.prisma.pushSubscription.count()).toBe(0);
    });

    it('only addresses of browser push services; other hosts are never called', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      for (const endpoint of [
        'https://push.example.com/send/x',
        'https://10.0.0.5/internal',
        'https://localhost/admin',
        'https://fcm.googleapis.com.evil.example/x',
        'https://fcm.googleapis.com:8443/fcm/send/x',
        'https://user:pass@fcm.googleapis.com/fcm/send/x',
      ]) {
        const bad = await ctx
          .http()
          .post('/v1/me/push-subscriptions')
          .set(kasia.auth)
          .send({ endpoint, keys: KEYS })
          .expect(400);
        expectError(bad.body, 'VALIDATION_ERROR');
      }
      for (const endpoint of [
        'https://updates.push.services.mozilla.com/wpush/v2/abc',
        'https://web.push.apple.com/QAbc',
        'https://wns2-par02p.notify.windows.com/w/?token=abc',
      ]) {
        await subscribe(kasia, endpoint);
      }
      expect(await ctx.prisma.pushSubscription.count({ where: { userId: kasia.userId } })).toBe(3);

      // A row saved before the check is dropped instead of being called.
      await ctx.prisma.pushSubscription.create({
        data: {
          userId: kasia.userId,
          endpoint: 'https://intranet.example/hook',
          p256dh: KEYS.p256dh,
          auth: KEYS.auth,
        },
      });
      await bookOnline(kasiaId, 10);
      await deliver();
      expect(ctx.push.sent.map((m) => m.endpoint)).not.toContain('https://intranet.example/hook');
      expect(ctx.push.sent).toHaveLength(3);
      expect(
        await ctx.prisma.pushSubscription.count({
          where: { endpoint: 'https://intranet.example/hook' },
        }),
      ).toBe(0);
    });

    it(`keeps the ${MAX_DEVICES} newest devices of an account`, async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      for (let i = 0; i <= MAX_DEVICES; i += 1) await subscribe(kasia, device(`d${i}`));
      const left = await ctx.prisma.pushSubscription.findMany({ where: { userId: kasia.userId } });
      expect(left).toHaveLength(MAX_DEVICES);
      expect(left.map((s) => s.endpoint)).not.toContain(device('d0'));

      // Subscribing an old device again makes it the newest one.
      await subscribe(kasia, device('d1'));
      await subscribe(kasia, device('d-new'));
      const after = (
        await ctx.prisma.pushSubscription.findMany({ where: { userId: kasia.userId } })
      ).map((s) => s.endpoint);
      expect(after).toHaveLength(MAX_DEVICES);
      expect(after).toContain(device('d1'));
      expect(after).toContain(device('d-new'));
      expect(after).not.toContain(device('d2'));
    });

    it('no push after leaving the team', async () => {
      const kasia = await joinAsStaff('kasia@example.com', kasiaId);
      await subscribe(kasia, device('kasia-phone'));
      await bookOnline(kasiaId, 10);
      await ctx.prisma.membership.deleteMany({ where: { userId: kasia.userId } });
      await deliver();
      expect(ctx.push.sent).toHaveLength(0);
    });
  });
});
