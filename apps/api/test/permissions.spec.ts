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
    const own = res.body.find((a: { staff: { id: string } }) => a.staff.id === kasiaStaffId);
    expect(own).toMatchObject({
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
    await ctx.http().get(`${base}/appointments/${ola.body.id}`).set(kasia.auth).expect(200);
    for (const [action, body] of [
      ['reschedule', { version: 1, start: at(17) }],
      ['cancel', { version: 1, reason: 'x' }],
    ] as const)
      await ctx
        .http()
        .post(`${base}/appointments/${ola.body.id}/${action}`)
        .set(kasia.auth)
        .send(body)
        .expect(403);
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

describe('the calendar of the whole team', () => {
  const card = (id: string) => ctx.http().get(`${base}/appointments/${id}`).set(kasia.auth);
  const full = () =>
    ctx.http().get(`${base}/calendar`).query({ from: day, to: day }).set(kasia.auth).expect(200);
  const ids = (list: { id: string }[]) => list.map((x) => x.id);

  it('is open by default, own column first; an explicit "no" of a category or a person closes it', async () => {
    // The salon's order puts Ola before Kasia.
    await ctx.prisma.staffMember.update({ where: { id: kasiaStaffId }, data: { sortOrder: 9 } });
    const mine = await book(kasiaStaffId, 10).expect(201);
    const other = await book(olaStaffId, 11).expect(201);
    const catalog = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/permissions`)
      .set(kasia.auth)
      .expect(200);
    expect(catalog.body.permissions).toContainEqual({ key: 'viewAllAppointments', default: true });
    expect(catalog.body.permissions).toContainEqual({
      key: 'manageAllAppointments',
      default: false,
    });

    let body = (await full()).body;
    expect(ids(body.staff)).toEqual([kasiaStaffId, olaStaffId]);
    expect(ids(body.appointments)).toEqual([mine.body.id, other.body.id]);

    const closed = async () => {
      body = (await full()).body;
      expect(ids(body.staff)).toEqual([kasiaStaffId]);
      expect(ids(body.appointments)).toEqual([mine.body.id]);
      await card(other.body.id).expect(404);
    };
    const junior = await createCategory('Junior', { viewAllAppointments: false }).expect(201);
    await setKasia(junior.body.id);
    await closed();
    // A category that does not mention it follows the default; a person's "no" is stronger.
    const senior = await createCategory('Senior', { viewClientContacts: true }).expect(201);
    await setKasia(senior.body.id);
    expect(ids((await full()).body.staff)).toHaveLength(2);
    await setKasia(senior.body.id, { viewAllAppointments: false });
    await closed();
    await setKasia(junior.body.id, { viewAllAppointments: true });
    expect(ids((await full()).body.staff)).toHaveLength(2);
  });

  it("shows who, when and for what in a colleague's visit, and nothing private or paid", async () => {
    // Every right about one's own clients and money is on: it stays about one's own.
    await setKasia(null, {
      viewClientContacts: true,
      viewClientHistory: true,
      viewClientNotes: true,
      editClientNotes: true,
      viewOwnEarnings: true,
    });
    const mine = await book(kasiaStaffId, 10, owner.auth, { note: 'Moja' }).expect(201);
    const other = await book(olaStaffId, 11, owner.auth, {
      note: 'Sekret',
      customer: { name: 'Ewa Lis', phone: '+48600000003', email: 'ewa@example.com' },
    }).expect(201);
    await ctx.prisma.appointment.update({
      where: { id: other.body.id },
      data: { wishNote: 'Cisza', tipGrosze: 500, paidAt: new Date(), paymentMethod: 'cash' },
    });
    const hidden = {
      customer: { name: 'Ewa Lis', phone: null, email: null },
      service: { name: 'Strzyżenie' },
      staff: { id: olaStaffId },
      priceGrosze: null,
      discountGrosze: null,
      note: null,
      wishes: { mood: null, drink: null, note: null },
      paidAt: null,
      paymentMethod: null,
      tipGrosze: 0,
      coupons: [],
      reservedProducts: [],
    };
    const { appointments } = (await full()).body;
    expect(appointments[0]).toMatchObject({
      note: 'Moja',
      priceGrosze: 8000,
      customer: { phone: '+48600000002' },
    });
    expect(appointments[1]).toMatchObject(hidden);
    const opened = (await card(other.body.id).expect(200)).body;
    expect(opened).toMatchObject({ ...hidden, history: [] });
    expect(JSON.stringify([appointments[1], opened])).not.toMatch(
      /Sekret|Cisza|\+48600000003|ewa@example/,
    );

    // The rest of the visit and the client's card stay closed.
    for (const part of ['photos', 'reservations', 'products', 'gift-voucher-payments'])
      await ctx
        .http()
        .get(`${base}/appointments/${other.body.id}/${part}`)
        .set(kasia.auth)
        .expect(403);
    const customer = (id: string) =>
      ctx.http().get(`/v1/organizations/${orgId}/customers/${id}`).set(kasia.auth);
    await customer(mine.body.customer.id).expect(200);
    await customer(other.body.customer.id).expect(404);
    // Nor can a colleague's client be booked by the id from the calendar.
    await book(kasiaStaffId, 14, kasia.auth, {
      customer: undefined,
      customerId: other.body.customer.id,
    }).expect(404);

    // A cancelled visit is no longer part of the calendar.
    await ctx.prisma.appointment.update({
      where: { id: other.body.id },
      data: { status: 'cancelled', cancelReason: 'Choroba' },
    });
    expect(ids((await full()).body.appointments)).toEqual([mine.body.id]);
    await card(other.body.id).expect(404);
  });

  it("keeps colleagues' reviews closed", async () => {
    const mine = await book(kasiaStaffId, 10).expect(201);
    const other = await book(olaStaffId, 10).expect(201);
    await ctx.prisma.visitReview.createMany({
      data: [
        { appointmentId: mine.body.id, locationId, staffId: kasiaStaffId, rating: 5 },
        { appointmentId: other.body.id, locationId, staffId: olaStaffId, rating: 2 },
      ],
    });
    const reviews = async () =>
      (await ctx.http().get(`${base}/reviews`).set(kasia.auth).expect(200)).body.items.map(
        (r: { rating: number }) => r.rating,
      );
    expect(await reviews()).toEqual([5]);
    await setKasia(null, { manageAllAppointments: true });
    expect((await reviews()).sort()).toEqual([2, 5]);
  });

  it("shows colleagues' hours, absences and blocks without the reason", async () => {
    const off = (staffId: string, note: string) =>
      ctx
        .http()
        .post(`${base}/staff/${staffId}/time-off`)
        .set(owner.auth)
        .send({ start: `${day}T09:00`, end: `${day}T10:00`, note })
        .expect(201);
    const block = (staffId: string, reason: string) =>
      ctx
        .http()
        .post(`${base}/time-blocks`)
        .set(owner.auth)
        .send({ staffId, start: at(12), end: at(13), reason })
        .expect(201);
    await off(kasiaStaffId, 'Urlop');
    await off(olaStaffId, 'Lekarz');
    await block(kasiaStaffId, 'Szkolenie');
    const olas = await block(olaStaffId, 'Prywatne');

    const reasons = async () => {
      const { body } = await full();
      expect(body.staff[1].days[0].intervals).toEqual([{ start: '09:00', end: '18:00' }]);
      const of = (list: { staffId: string }[], id: string) => list.find((x) => x.staffId === id);
      const listed = await ctx
        .http()
        .get(`${base}/time-blocks`)
        .query({ from: day, to: day })
        .set(kasia.auth)
        .expect(200);
      const plain = await ctx
        .http()
        .get(`${base}/staff/${olaStaffId}/time-off`)
        .set(kasia.auth)
        .expect(200);
      expect(of(body.timeOff, kasiaStaffId)).toMatchObject({ note: 'Urlop' });
      expect(of(body.blocks, kasiaStaffId)).toMatchObject({ reason: 'Szkolenie' });
      return [
        of(body.timeOff, olaStaffId),
        of(body.blocks, olaStaffId),
        of(listed.body, olaStaffId),
        plain.body[0],
      ].map((x) => x.note ?? x.reason ?? null);
    };
    expect(await reasons()).toEqual([null, null, null, null]);
    await ctx
      .http()
      .delete(`${base}/time-blocks/${olas.body.id}`)
      .set(kasia.auth)
      .send({ version: olas.body.version })
      .expect(403);
    await setKasia(null, { manageAllAppointments: true });
    expect(await reasons()).toEqual(['Lekarz', 'Prywatne', 'Prywatne', 'Lekarz']);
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
    // Every day, so that the visits already booked still fit (N29 asks about the others).
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '08:00', end: '20:00' }],
      })),
    });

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

  it('N113: restricts the same session after a specialist loses salon permissions', async () => {
    const mine = await book(kasiaStaffId, 10).expect(201);
    const other = await book(olaStaffId, 11, owner.auth, {
      customer: { name: 'Ewa Testowa', phone: '+48600000003' },
    }).expect(201);
    const product = await addProduct(owner.auth).expect(201);
    const read = (path: string) => ctx.http().get(path).set(kasia.auth);
    const customer = (id: string) => read(`${org()}/customers/${id}`);
    const products = async () => (await read(`${base}/products`).expect(200)).body.products;
    const settings = `${base}/staff-alert-settings`;

    await setLevel('specialist_pro', { manageShop: true, viewReports: true, manageSettings: true });
    await reports().expect(200);
    await read(settings).expect(200);
    expect(await products()).toContainEqual(
      expect.objectContaining({ id: product.body.id, purchasePriceGrosze: 2000 }),
    );
    await ctx
      .http()
      .get(`${org()}/customers/${other.body.customer.id}`)
      .set(owner.auth)
      .expect(200);

    await setLevel('specialist', { viewAllAppointments: false });
    await customer(mine.body.customer.id).expect(200);
    await customer(other.body.customer.id).expect(404);
    await read(`${org()}/customers`).expect(403);
    await reports().expect(403);
    await read(settings).expect(403);
    expect((await renameSalon()).status).toBe(403);
    expect(await products()).toContainEqual(
      expect.objectContaining({
        id: product.body.id,
        priceGrosze: 4500,
        purchasePriceGrosze: null,
      }),
    );
    const counter = await read(`${base}/counter-sales/products`).expect(200);
    const item = counter.body.products.find((row: { id: string }) => row.id === product.body.id);
    expect(item).toMatchObject({ priceGrosze: 4500 });
    expect(item).not.toHaveProperty('purchasePriceGrosze');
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
