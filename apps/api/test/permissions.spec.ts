import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const TZ = 'Europe/Warsaw';

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
let serviceId: string;
let kasiaStaffId: string;
let olaStaffId: string;
let kasiaMembershipId: string;
let day: string;

const at = (hh: number, mm = 0): string =>
  new Date(zonedToInstant(day, hh * 60 + mm, TZ)).toISOString();

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const staffIds: string[] = [];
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
    staffIds.push(staff.body.id);
  }
  [kasiaStaffId, olaStaffId] = staffIds as [string, string];

  kasia = await signUp(ctx, 'kasia@example.com');
  const membership = await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
  kasiaMembershipId = membership.id;
  await ctx.prisma.staffMember.update({
    where: { id: kasiaStaffId },
    data: { userId: kasia.userId },
  });
  day = addDays(localToday(Date.now(), TZ), 3);
});

// ── Helpers ───────────────────────────────────────────

const book = (staffId: string, hh: number, auth = owner.auth, extra: object = {}) =>
  ctx
    .http()
    .post(`${base}/appointments`)
    .set(auth)
    .send({
      serviceId,
      staffId,
      start: at(hh),
      customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
      ...extra,
    });

const calendar = (auth = kasia.auth) =>
  ctx.http().get(`${base}/appointments`).query({ from: day, to: day }).set(auth);

async function memberVersion(): Promise<number> {
  const row = await ctx.prisma.membership.findUniqueOrThrow({ where: { id: kasiaMembershipId } });
  return row.version;
}

/** Sets Kasia's category and exceptions as the owner (expects 200). */
async function setKasia(staffCategoryId: string | null, overrides: object = {}) {
  return ctx
    .http()
    .put(`/v1/organizations/${orgId}/members/${kasiaMembershipId}/permissions`)
    .set(owner.auth)
    .send({ version: await memberVersion(), staffCategoryId, overrides })
    .expect(200);
}

const createCategory = (name: string, permissions: object) =>
  ctx
    .http()
    .post(`/v1/organizations/${orgId}/staff-categories`)
    .set(owner.auth)
    .send({ name, permissions });

// ── Tests ─────────────────────────────────────────────

describe('defaults for a staff member', () => {
  it('sees own appointments with the client name, but no contacts and no price', async () => {
    await book(kasiaStaffId, 10).expect(201);
    await book(olaStaffId, 10).expect(201);
    const res = await calendar().expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      staff: { id: kasiaStaffId },
      service: { name: 'Strzyżenie' },
      customer: { name: 'Jan Nowak', phone: null, email: null },
      priceGrosze: null,
      status: 'confirmed',
    });
    // The owner still sees everything.
    const all = await calendar(owner.auth).expect(200);
    expect(all.body).toHaveLength(2);
    expect(all.body[0].customer.phone).toBe('+48600000002');
    expect(all.body[0].priceGrosze).toBe(8000);
  });

  it('may create, move and cancel own appointments, nothing else', async () => {
    const own = await book(kasiaStaffId, 10, kasia.auth).expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${own.body.id}/reschedule`)
      .set(kasia.auth)
      .send({ version: 1, start: at(12) })
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${own.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 2, reason: 'Klient prosił' })
      .expect(200);

    expectError((await book(olaStaffId, 14, kasia.auth).expect(403)).body, 'FORBIDDEN');
    const ola = await book(olaStaffId, 15).expect(201);
    await ctx.http().get(`${base}/appointments/${ola.body.id}`).set(kasia.auth).expect(404);
    // Moving own appointment to another staff member is acting for them.
    const mine = await book(kasiaStaffId, 16, kasia.auth).expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${mine.body.id}/reschedule`)
      .set(kasia.auth)
      .send({ version: 1, start: at(16), staffId: olaStaffId })
      .expect(403);
  });

  it('may not book outside working hours', async () => {
    await book(kasiaStaffId, 20, kasia.auth, { allowOutsideHours: true }).expect(403);
  });

  it('may not manage categories or see the member list', async () => {
    await ctx.http().get(`/v1/organizations/${orgId}/members`).set(kasia.auth).expect(403);
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/staff-categories`)
      .set(kasia.auth)
      .send({ name: 'Me' })
      .expect(403);
  });

  it('the catalog tells the interface what the caller may do', async () => {
    const mine = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/permissions`)
      .set(kasia.auth)
      .expect(200);
    expect(mine.body.me).toMatchObject({
      role: 'staff',
      permissions: { createOwnAppointments: true, viewClientContacts: false },
    });
    expect(mine.body.permissions).toContainEqual({ key: 'viewClientContacts', default: false });
    const owners = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/permissions`)
      .set(owner.auth)
      .expect(200);
    expect(Object.values(owners.body.me.permissions).every(Boolean)).toBe(true);
  });
});

describe('categories and personal exceptions', () => {
  it('a category grants, a personal exception overrides it, effective on the next request', async () => {
    await book(kasiaStaffId, 10).expect(201);
    const senior = await createCategory('Senior', {
      viewClientContacts: true,
      viewOwnEarnings: true,
    }).expect(201);

    await setKasia(senior.body.id);
    let res = await calendar().expect(200);
    expect(res.body[0].customer.phone).toBe('+48600000002');
    expect(res.body[0].priceGrosze).toBe(8000);

    const member = await setKasia(senior.body.id, { viewClientContacts: false });
    expect(member.body.permissions).toMatchObject({
      viewClientContacts: false,
      viewOwnEarnings: true,
    });
    res = await calendar().expect(200);
    expect(res.body[0].customer.phone).toBeNull();
    expect(res.body[0].priceGrosze).toBe(8000);
  });

  it('a personal exception can also grant what the category denies', async () => {
    const junior = await createCategory('Junior', { createOwnAppointments: false }).expect(201);
    await setKasia(junior.body.id);
    await book(kasiaStaffId, 10, kasia.auth).expect(403);
    await setKasia(junior.body.id, { createOwnAppointments: true });
    await book(kasiaStaffId, 10, kasia.auth).expect(201);
  });

  it('viewing all appointments does not allow changing them', async () => {
    const ola = await book(olaStaffId, 10).expect(201);
    await setKasia(null, { viewAllAppointments: true });
    const res = await calendar().expect(200);
    expect(res.body.map((a: { id: string }) => a.id)).toEqual([ola.body.id]);
    await ctx
      .http()
      .post(`${base}/appointments/${ola.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 1, reason: 'x' })
      .expect(403);
    await setKasia(null, { viewAllAppointments: true, manageAllAppointments: true });
    await ctx
      .http()
      .post(`${base}/appointments/${ola.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 1, reason: 'Recepcja' })
      .expect(200);
  });

  it('turning off "change own appointments" blocks cancel and move', async () => {
    const own = await book(kasiaStaffId, 10, kasia.auth).expect(201);
    await setKasia(null, { changeOwnAppointments: false });
    await ctx
      .http()
      .post(`${base}/appointments/${own.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 1, reason: 'x' })
      .expect(403);
  });

  it('deleting a category returns its members to the defaults', async () => {
    await book(kasiaStaffId, 10).expect(201);
    const senior = await createCategory('Senior', { viewClientContacts: true }).expect(201);
    await setKasia(senior.body.id);
    await ctx
      .http()
      .delete(`/v1/organizations/${orgId}/staff-categories/${senior.body.id}`)
      .set(owner.auth)
      .expect(204);
    const res = await calendar().expect(200);
    expect(res.body[0].customer.phone).toBeNull();
    const members = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/members`)
      .set(owner.auth)
      .expect(200);
    const k = members.body.find(
      (x: { membershipId: string }) => x.membershipId === kasiaMembershipId,
    );
    expect(k.staffCategoryId).toBeNull();
  });

  it('rejects unknown permissions, duplicate names, stale versions and non-staff members', async () => {
    await createCategory('X', { flyToTheMoon: true }).expect(400);
    await createCategory('Senior', {}).expect(201);
    expectError((await createCategory('Senior', {}).expect(409)).body, 'CATEGORY_NAME_TAKEN');

    await setKasia(null, { viewClientContacts: true });
    expectError(
      (
        await ctx
          .http()
          .put(`/v1/organizations/${orgId}/members/${kasiaMembershipId}/permissions`)
          .set(owner.auth)
          .send({ version: 1, staffCategoryId: null, overrides: {} })
          .expect(409)
      ).body,
      'VERSION_CONFLICT',
    );

    const ownerMembership = await ctx.prisma.membership.findFirstOrThrow({
      where: { organizationId: orgId, role: 'owner' },
    });
    expectError(
      (
        await ctx
          .http()
          .put(`/v1/organizations/${orgId}/members/${ownerMembership.id}/permissions`)
          .set(owner.auth)
          .send({ version: 1, staffCategoryId: null, overrides: {} })
          .expect(400)
      ).body,
      'NOT_A_STAFF_MEMBER',
    );
  });

  it('a manager may see categories and members and set the levels of their own staff', async () => {
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/staff-categories`)
      .set(manager.auth)
      .expect(200);
    const members = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/members`)
      .set(manager.auth)
      .expect(200);
    expect(members.body).toHaveLength(3);
    const changed = await ctx
      .http()
      .put(`/v1/organizations/${orgId}/members/${kasiaMembershipId}/permissions`)
      .set(manager.auth)
      .send({
        version: 1,
        access: 'reception',
        staffCategoryId: null,
        overrides: { viewClientContacts: true },
      })
      .expect(200);
    expect(changed.body).toMatchObject({ access: 'reception', permissions: { frontDesk: true } });
    // Categories and removing people stay with the owner.
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/staff-categories`)
      .set(manager.auth)
      .send({ name: 'Senior' })
      .expect(403);
    await ctx
      .http()
      .delete(`/v1/organizations/${orgId}/members/${kasiaMembershipId}`)
      .set(manager.auth)
      .expect(403);

    // A staff member of another location is not theirs.
    await ctx.prisma.membershipLocation.deleteMany({
      where: { membership: { userId: manager.userId } },
    });
    await ctx
      .http()
      .put(`/v1/organizations/${orgId}/members/${kasiaMembershipId}/permissions`)
      .set(manager.auth)
      .send({ version: 2, access: 'specialist', staffCategoryId: null, overrides: {} })
      .expect(404);
  });

  it('every change of permissions is written to the audit log', async () => {
    const senior = await createCategory('Senior', { viewClientContacts: true }).expect(201);
    await setKasia(senior.body.id, { viewOwnEarnings: true });
    const log = await ctx.prisma.auditLog.findMany({
      where: { organizationId: orgId, action: { startsWith: 'staff_category' } },
    });
    expect(log.map((l) => l.action)).toEqual(['staff_category.created']);
    const change = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'membership.permissions_changed', entityId: kasiaMembershipId },
    });
    expect(change.actorUserId).toBe(owner.userId);
    expect(change.metadata).toMatchObject({
      staffCategoryId: senior.body.id,
      overrides: { viewOwnEarnings: true },
    });
  });
});

// ── Access levels (owner's decision 28.11.2026) ───────

/** Sets Kasia's access level and exceptions (sections) as the owner. */
async function setLevel(access: string, overrides: object = {}) {
  return ctx
    .http()
    .put(`/v1/organizations/${orgId}/members/${kasiaMembershipId}/permissions`)
    .set(owner.auth)
    .send({ version: await memberVersion(), access, staffCategoryId: null, overrides })
    .expect(200);
}

const org = () => `/v1/organizations/${orgId}`;

async function locationVersion(): Promise<number> {
  const row = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  return row.version;
}

const addProduct = (auth = kasia.auth) =>
  ctx
    .http()
    .post(`${base}/products`)
    .set(auth)
    .send({ name: 'Pomada', priceGrosze: 4500, purchasePriceGrosze: 2000 });

const addService = (auth = kasia.auth) =>
  ctx
    .http()
    .post(`${base}/services`)
    .set(auth)
    .send({ name: 'Broda', durationMinutes: 30, priceGrosze: 5000 });

const reports = (auth = kasia.auth) =>
  ctx.http().get(`${base}/reports`).query({ from: day, to: day }).set(auth);

const renameSalon = async (auth = kasia.auth) =>
  ctx
    .http()
    .patch(`${org()}/locations/${locationId}`)
    .set(auth)
    .send({ version: await locationVersion(), name: 'Nowa nazwa' });

const setHours = (auth = kasia.auth) =>
  ctx
    .http()
    .put(`${base}/staff/${olaStaffId}/working-hours`)
    .set(auth)
    .send({ days: [{ weekday: 1, intervals: [{ start: '10:00', end: '16:00' }] }] });

describe('access levels', () => {
  it('a specialist by default: own calendar only, no sections, no client list', async () => {
    const me = await ctx.http().get(`${org()}/permissions`).set(kasia.auth).expect(200);
    expect(me.body.me).toMatchObject({
      role: 'staff',
      access: 'specialist',
      permissions: {
        frontDesk: false,
        manageShop: false,
        manageServices: false,
        manageTeam: false,
        viewReports: false,
        manageSettings: false,
      },
    });
    expect(me.body.sections).toEqual([
      'manageShop',
      'manageServices',
      'manageTeam',
      'viewReports',
      'manageSettings',
    ]);
    await ctx.http().get(`${org()}/customers`).set(kasia.auth).expect(403);
    await addProduct().expect(403);
    await addService().expect(403);
    await reports().expect(403);
    expectError((await renameSalon()).body, 'FORBIDDEN');
    await setHours().expect(403);
  });

  it('sections switched on do nothing for a plain specialist', async () => {
    const member = await setLevel('specialist', { manageShop: true, manageSettings: true });
    expect(member.body.permissions).toMatchObject({ manageShop: false, manageSettings: false });
    await addProduct().expect(403);
    expect((await renameSalon()).status).toBe(403);
  });

  it('reception: every calendar and client, prices to take payment, no settings or reports', async () => {
    const ola = await book(olaStaffId, 10).expect(201);
    const member = await setLevel('reception', { viewClientContacts: false });
    expect(member.body).toMatchObject({
      access: 'reception',
      permissions: {
        frontDesk: true,
        viewAllAppointments: true,
        manageAllAppointments: true,
        viewClientContacts: true,
        viewOwnEarnings: false,
        manageSettings: false,
      },
    });

    const res = await calendar().expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      customer: { phone: '+48600000002' },
      priceGrosze: 8000,
    });
    // Books and changes any specialist's visits.
    await book(olaStaffId, 14, kasia.auth).expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${ola.body.id}/cancel`)
      .set(kasia.auth)
      .send({ version: 1, reason: 'Klient prosił' })
      .expect(200);

    // Clients: list, add, edit.
    const list = await ctx.http().get(`${org()}/customers`).set(kasia.auth).expect(200);
    const jan = list.body.find((c: { name: string }) => c.name === 'Jan Nowak');
    expect(jan).toBeTruthy();
    await ctx
      .http()
      .post(`${org()}/customers`)
      .set(kasia.auth)
      .send({ name: 'Anna Kowalska', phone: '+48600100200' })
      .expect(201);
    const card = await ctx.http().get(`${org()}/customers/${jan.id}`).set(kasia.auth).expect(200);
    await ctx
      .http()
      .patch(`${org()}/customers/${jan.id}`)
      .set(kasia.auth)
      .send({ version: card.body.version, phone: '+48600100201' })
      .expect(200);

    // Nothing of the salon's management.
    await reports().expect(403);
    expect((await renameSalon()).status).toBe(403);
    await addService().expect(403);
    await addProduct().expect(403);
    await setHours().expect(403);
    await ctx.http().get(`${org()}/members`).set(kasia.auth).expect(403);
    await ctx.http().get(`${org()}/audit-log`).set(kasia.auth).expect(403);
    await ctx.http().get(`${org()}/loyalty/program`).set(kasia.auth).expect(403);
    await ctx.http().get(`${org()}/customers/export.csv`).set(kasia.auth).expect(403);
  });

  it('specialist pro: only the sections switched on, each checked by the server', async () => {
    await book(olaStaffId, 10).expect(201);
    await setLevel('specialist_pro');
    await addProduct().expect(403);

    await setLevel('specialist_pro', { manageShop: true });
    const product = await addProduct().expect(201);
    expect(product.body.purchasePriceGrosze).toBe(2000);
    await addService().expect(403);
    await reports().expect(403);
    await ctx.http().get(`${org()}/customers`).set(kasia.auth).expect(403);

    await setLevel('specialist_pro', { manageServices: true });
    await addService().expect(201);
    await addProduct().expect(403);

    await setLevel('specialist_pro', { manageTeam: true });
    await setHours().expect(200);
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(kasia.auth)
      .send({ displayName: 'Ewa', serviceIds: [serviceId] })
      .expect(201);
    // Levels and invitations stay with the owner and managers.
    await ctx.http().get(`${org()}/members`).set(kasia.auth).expect(403);
    await ctx
      .http()
      .put(`${org()}/members/${kasiaMembershipId}/permissions`)
      .set(kasia.auth)
      .send({ version: await memberVersion(), access: 'reception', staffCategoryId: null })
      .expect(403);

    await setLevel('specialist_pro', { viewReports: true });
    const report = await reports().expect(200);
    expect(report.body).toBeTruthy();
    expect((await renameSalon()).status).toBe(403);

    await setLevel('specialist_pro', { manageSettings: true });
    await renameSalon().then((r) => expect(r.status).toBe(200));
    await ctx.http().get(`${org()}/loyalty/program`).set(kasia.auth).expect(200);
    await reports().expect(403);
    // Integrations, deleting the salon's people and the history stay with the owner.
    await ctx.http().get(`${org()}/audit-log`).set(kasia.auth).expect(403);
  });

  it('categories hold the basic permissions only; the level is written to the audit log', async () => {
    await createCategory('Senior', { manageShop: true }).expect(400);
    await setLevel('specialist_pro', { manageShop: true });
    const change = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'membership.permissions_changed', entityId: kasiaMembershipId },
    });
    expect(change.metadata).toMatchObject({
      access: 'specialist_pro',
      overrides: { manageShop: true },
    });
  });
});
