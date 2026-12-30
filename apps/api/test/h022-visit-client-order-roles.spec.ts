import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PermissionMap } from '../src/organizations/permissions';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const client = { name: 'Jan Lis', phone: '+48600100100', email: 'jan@example.com' };
const otherClient = { name: 'Anna Nowak', phone: '+48600200200', email: 'anna@example.com' };
const address = { street: 'Polna 2', postalCode: '00-001', city: 'Warszawa' };

// Pin the expected PermissionsService catalog independently of the routes being tested.
// The team calendar is open by default. Shop access alone grants neither visits nor contacts.
const granted = {
  createOwnAppointments: true,
  changeOwnAppointments: true,
  viewAllAppointments: true,
  manageAllAppointments: true,
  viewClientContacts: true,
  viewClientHistory: true,
  viewClientNotes: true,
  editClientNotes: true,
  manageShop: true,
} satisfies PermissionMap;
const restricted = {
  createOwnAppointments: false,
  changeOwnAppointments: false,
  viewAllAppointments: true,
  manageAllAppointments: false,
  viewClientContacts: false,
  viewClientHistory: false,
  viewClientNotes: false,
  editClientNotes: false,
  manageShop: false,
} satisfies PermissionMap;
const roles = [
  { label: 'owner', role: 'owner', overrides: {}, expected: granted },
  { label: 'manager', role: 'manager', overrides: {}, expected: granted },
  { label: 'staff with grants', role: 'staff', overrides: granted, expected: granted },
  {
    label: 'staff without grants',
    role: 'staff',
    overrides: { createOwnAppointments: false, changeOwnAppointments: false },
    expected: restricted,
  },
  {
    label: 'staff managing visits without contacts or shop access',
    role: 'staff',
    overrides: { manageAllAppointments: true, viewClientNotes: true },
    expected: {
      ...restricted,
      createOwnAppointments: true,
      changeOwnAppointments: true,
      manageAllAppointments: true,
      viewClientNotes: true,
    },
  },
  {
    label: 'staff with shop only',
    role: 'staff',
    overrides: { manageShop: true, viewAllAppointments: false },
    expected: {
      ...restricted,
      createOwnAppointments: true,
      changeOwnAppointments: true,
      viewAllAppointments: false,
      manageShop: true,
    },
  },
] as const;

let ctx: TestContext;
let day: string;
const at = (hour: number) => new Date(zonedToInstant(day, hour * 60, tz)).toISOString();

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

async function salon(owner: SignedInUser, name: string) {
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, name);
  const org = `/v1/organizations/${orgId}`;
  const base = `${org}/locations/${locationId}`;
  const visits = base + '/appointments';
  const customers = org + '/customers';
  const orders = base + '/shop/orders';
  const { id: serviceId } = await ctx.prisma.service.create({
    data: { locationId, name: 'Cut', priceGrosze: 5000, durationMinutes: 30 },
  });
  const staff = async (displayName: string) =>
    ctx.prisma.staffMember.create({
      data: {
        locationId,
        displayName,
        services: { create: { serviceId } },
        workingHours: {
          create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            startMinute: 540,
            endMinute: 1080,
          })),
        },
      },
    });
  const mine = await staff('Ola');
  const colleague = await staff('Kasia');
  async function book(staffId: string, customer: typeof client, hour: number) {
    const { body } = await ctx
      .http()
      .post(visits)
      .set(owner.auth)
      .send({ staffId, serviceId, customer, start: at(hour), note: 'Visit note' })
      .expect(201);
    return { id: body.id as string, customerId: body.customer.id as string, staffId };
  }
  const own = await book(mine.id, client, 10);
  const other = await book(colleague.id, otherClient, 11);
  const order = await ctx.prisma.shopOrder.create({
    data: {
      locationId,
      tokenHash: locationId,
      ...client,
      ...address,
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 1000,
      totalGrosze: 5500,
      items: { create: { name: 'Comb', quantity: 1, unitPriceGrosze: 4500 } },
    },
  });
  return { orgId, locationId, org, base, visits, customers, orders, serviceId, own, other, order };
}

describe.each(roles)('H022 — $label', ({ role, overrides, expected }) => {
  let s: Awaited<ReturnType<typeof salon>>;
  let owner: SignedInUser;
  let actor: SignedInUser;
  const frontDesk = role !== 'staff';
  const canManage = expected.manageAllAppointments;
  const ownWrite = expected.changeOwnAppointments ? 200 : 403;
  const otherContacts = canManage && expected.viewClientContacts;
  const otherRead = expected.viewAllAppointments ? 200 : 404;
  const otherWrite = !expected.viewAllAppointments ? 404 : canManage ? 200 : 403;
  const get = (path: string) => ctx.http().get(path).set(actor.auth);
  const post = (path: string, data: object) => ctx.http().post(path).set(actor.auth).send(data);

  // Reuse accounts within a row, but give each test a separate organization and records.
  let number = 0;
  beforeAll(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
    actor = role === 'owner' ? owner : await signUp(ctx, 'member@example.com');
  });

  beforeEach(async () => {
    day = addDays(localToday(Date.now(), tz), 3);
    s = await salon(owner, `Central ${++number}`);
    if (role !== 'owner') {
      await ctx.prisma.membership.create({
        data: {
          organizationId: s.orgId,
          userId: actor.userId,
          role,
          staffAccess: 'specialist_pro',
          permissionOverrides: overrides,
          locations: { create: { locationId: s.locationId } },
        },
      });
    }
    await ctx.prisma.staffMember.update({
      where: { id: s.own.staffId },
      data: { userId: actor.userId },
    });
    const { body } = await get(s.org + '/permissions').expect(200);
    expect(body.me).toMatchObject({ role, permissions: { ...expected, frontDesk } });
  });

  it('distinguishes calendar visibility from full visit details', async () => {
    const dates = `?from=${day}&to=${day}`;
    const list = await get(s.visits + dates).expect(200);
    const calendar = await get(s.base + '/calendar' + dates).expect(200);
    const own = {
      id: s.own.id,
      note: 'Visit note',
      customer: {
        phone: expected.viewClientContacts ? client.phone : null,
        email: expected.viewClientContacts ? client.email : null,
      },
    };
    const other = {
      id: s.other.id,
      note: canManage ? 'Visit note' : null,
      customer: {
        name: otherClient.name,
        phone: otherContacts ? otherClient.phone : null,
        email: otherContacts ? otherClient.email : null,
      },
    };
    for (const rows of [list.body, calendar.body.appointments]) {
      expect(rows).toMatchObject(expected.viewAllAppointments ? [own, other] : [own]);
    }
    expect((await get(s.visits + '/' + s.own.id).expect(200)).body).toMatchObject(own);
    const detail = await get(s.visits + '/' + s.other.id).expect(otherRead);
    if (expected.viewAllAppointments) {
      expect(detail.body).toMatchObject(other);
      expect(detail.body.history).toHaveLength(canManage ? 1 : 0);
    }
    for (const resource of ['photos', 'products', 'reservations']) {
      await get(`${s.visits}/${s.own.id}/${resource}`).expect(200);
      await get(`${s.visits}/${s.other.id}/${resource}`).expect(otherWrite);
    }
  });

  it('checks create, approve, move and cancel for both specialists', async () => {
    for (const visit of [s.own, s.other]) {
      const own = visit === s.own;
      const create = own ? expected.createOwnAppointments : canManage;
      const change = own ? ownWrite : otherWrite;
      await post(s.visits, {
        serviceId: s.serviceId,
        staffId: visit.staffId,
        start: at(14),
        customer: { name: 'Ewa Lis', phone: '+48600300300' },
      }).expect(create ? 201 : 403);
      const where = { id: visit.id };
      const before = await ctx.prisma.appointment.update({
        where,
        data: { approvalRequestedAt: new Date() },
      });
      const url = s.visits + '/' + visit.id;
      let version = before.version;
      await post(url + '/approve', { version }).expect(change);
      if (change === 200) version++;
      await post(url + '/reschedule', { version, start: at(15) }).expect(change);
      if (change === 200) version++;
      await post(url + '/cancel', { version, reason: 'Requested' }).expect(change);
      const after = await ctx.prisma.appointment.findUniqueOrThrow({ where });
      if (change === 200)
        expect(after).toMatchObject({
          status: 'cancelled',
          startAt: new Date(at(15)),
          approvalRequestedAt: null,
        });
      else expect(after).toEqual(before);
    }
    expect(await ctx.prisma.appointment.count({ where: { locationId: s.locationId } })).toBe(
      2 + Number(expected.createOwnAppointments) + Number(canManage),
    );
  });

  it('applies the visit change right to attendance, tip, payment and payment note', async () => {
    for (const visit of [s.own, s.other]) {
      const status = visit === s.own ? ownWrite : otherWrite;
      const url = s.visits + '/' + visit.id;
      const where = { id: visit.id };
      const startAt = new Date(Date.now() - 3_600_000);
      const endAt = new Date(+startAt + 1_800_000);
      const before = await ctx.prisma.appointment.update({
        where,
        data: { startAt, endAt, blockedUntil: endAt },
      });
      await post(url + '/status', { version: before.version, status: 'completed' }).expect(status);
      if (status !== 200) {
        expect(await ctx.prisma.appointment.findUniqueOrThrow({ where })).toEqual(before);
        await ctx.prisma.appointment.update({ where, data: { status: 'completed' } });
      }
      const done = await ctx.prisma.appointment.findUniqueOrThrow({ where });
      await ctx
        .http()
        .put(url + '/tip')
        .set(actor.auth)
        .send({ version: done.version, tipGrosze: 500 })
        .expect(status);
      await post(url + '/payment', {
        version: done.version + Number(status === 200),
        paid: true,
      }).expect(status);
      await ctx
        .http()
        .put(url + '/payment-note')
        .set(actor.auth)
        .send({ paymentNote: 'Cash' })
        .expect(status);
      const after = await ctx.prisma.appointment.findUniqueOrThrow({ where });
      if (status === 200)
        expect(after).toMatchObject({
          paidAt: expect.any(Date),
          tipGrosze: 500,
          paymentNote: 'Cash',
        });
      else expect(after).toEqual(done);
    }
    const { body } = await get(s.base + '/my-clients').expect(200);
    expect(body.items).toEqual([
      {
        id: s.own.customerId,
        name: client.name,
        visits: 1,
        lastVisitAt: expect.any(String),
      },
    ]);
  });

  it('separates personal history and notes from managing the client list and exporting it', async () => {
    const { customers, own, other } = s;
    const where = { id: own.customerId };
    const before = await ctx.prisma.customer.update({
      where,
      data: { note: 'Client note', tags: ['VIP'] },
    });
    const extra = await ctx
      .http()
      .post(s.visits)
      .set(owner.auth)
      .send({
        serviceId: s.serviceId,
        staffId: other.staffId,
        customerId: own.customerId,
        start: at(13),
      })
      .expect(201);
    const card = customers + '/' + own.customerId;
    expect((await get(card).expect(200)).body).toMatchObject({
      name: client.name,
      phone: expected.viewClientContacts ? client.phone : null,
      email: expected.viewClientContacts ? client.email : null,
      note: expected.viewClientNotes ? before.note : null,
      tags: expected.viewClientNotes ? before.tags : null,
      visits: expected.viewClientHistory
        ? [{ id: extra.body.id }, { id: own.id }]
        : [{ id: own.id }],
    });
    await get(customers + '/' + other.customerId).expect(canManage ? 200 : 404);
    for (const suffix of ['', '/tags', '/segments']) {
      await get(customers + suffix).expect(frontDesk ? 200 : 403);
    }
    const add = await post(customers, { name: 'New Client', phone: '+48600400400' }).expect(
      frontDesk ? 201 : 403,
    );
    expect(await ctx.prisma.customer.count({ where: { organizationId: s.orgId } })).toBe(
      frontDesk ? 3 : 2,
    );
    for (const path of [customers + '/export.csv', card + '/export']) {
      await get(path).expect(role === 'owner' ? 200 : 403);
    }
    const eraseId = frontDesk ? add.body.id : own.customerId;
    await post(`${customers}/${eraseId}/anonymize`, { version: 1 }).expect(
      role === 'owner' ? 200 : 403,
    );
    const patch = (data: object) => ctx.http().patch(card).set(actor.auth).send(data);
    await patch({ version: before.version, note: 'Updated', tags: ['New'] }).expect(
      expected.editClientNotes ? 200 : 403,
    );
    await patch({
      version: before.version + Number(expected.editClientNotes),
      name: 'Jan Nowak',
    }).expect(frontDesk ? 200 : 403);
    const after = await ctx.prisma.customer.findUniqueOrThrow({ where });
    if (!expected.editClientNotes) expect(after).toEqual(before);
    else
      expect(after).toMatchObject({
        name: frontDesk ? 'Jan Nowak' : client.name,
        note: 'Updated',
        tags: ['New'],
      });
  });

  it.each(['cancel', 'hand-over'])(
    'applies visit rights to reserved products — %s',
    async (action) => {
      const product = await ctx.prisma.product.create({
        data: {
          locationId: s.locationId,
          name: 'Comb',
          priceGrosze: 4500,
          country: 'PL',
          currency: 'PLN',
          stockQuantity: 5,
        },
      });
      const startAt = new Date(Date.now() - 3_600_000);
      const endAt = new Date(+startAt + 1_800_000);
      await ctx.prisma.appointment.updateMany({
        where: { locationId: s.locationId },
        data: { status: 'completed', startAt, endAt, blockedUntil: endAt },
      });
      const reserve = (appointmentId: string) =>
        ctx.prisma.productReservation.create({
          data: {
            locationId: s.locationId,
            appointmentId,
            productId: product.id,
            name: product.name,
            quantity: 1,
            unitPriceGrosze: 4500,
          },
        });
      const own = await reserve(s.own.id);
      const other = await reserve(s.other.id);
      const { body } = await get(s.base + '/shop/reservations?status=open').expect(200);
      expect(body.openCount).toBe(canManage ? 2 : 1);
      expect(body.orders).toHaveLength(body.openCount);
      expect(body.orders).toContainEqual(
        expect.objectContaining({
          id: own.id,
          clientPhone: expected.viewClientContacts ? client.phone : null,
          canCancel: expected.changeOwnAppointments,
          canHandOver: expected.changeOwnAppointments,
        }),
      );
      if (canManage)
        expect(body.orders).toContainEqual(
          expect.objectContaining({
            id: other.id,
            clientPhone: otherContacts ? otherClient.phone : null,
            canCancel: true,
            canHandOver: true,
          }),
        );
      for (const row of [own, other]) {
        const status = row === own ? ownWrite : otherWrite;
        await post(`${s.visits}/${row.appointmentId}/reservations/${row.id}/${action}`, {}).expect(
          status,
        );
        const after = await ctx.prisma.productReservation.findUniqueOrThrow({
          where: { id: row.id },
        });
        if (status === 200) expect(after.status).toBe(action === 'cancel' ? 'cancelled' : 'handed');
        else expect(after).toEqual(row);
      }
      const sales =
        action === 'cancel' ? 0 : Number(expected.changeOwnAppointments) + Number(canManage);
      expect(await ctx.prisma.productSale.count({ where: { productId: product.id } })).toBe(sales);
      expect(
        (await ctx.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity,
      ).toBe(5 - sales);
    },
  );

  it('requires shop access for listing and accepting orders, and contact access for delivery details', async () => {
    const status = expected.manageShop ? 200 : 403;
    const list = await get(s.orders).expect(status);
    const change = await post(`${s.orders}/${s.order.id}/status`, { status: 'accepted' }).expect(
      status,
    );
    const after = await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id: s.order.id } });
    if (!expected.manageShop) {
      expect(after).toEqual(s.order);
      return;
    }
    const order = {
      id: s.order.id,
      name: client.name,
      ...(expected.viewClientContacts
        ? { phone: client.phone, email: client.email, ...address }
        : { phone: null, email: null, street: null, postalCode: null, city: null }),
    };
    expect(list.body.orders).toMatchObject([{ ...order, status: 'new' }]);
    expect(change.body).toMatchObject({ ...order, status: 'accepted' });
    expect(after.status).toBe('accepted');
  });

  it('refuses another salon and its visit, client and order IDs without changing records', async () => {
    const foreign = await salon(await signUp(ctx, 'foreign@example.com'), 'South');
    const snapshot = async () => ({
      visits: await ctx.prisma.appointment.findMany({ orderBy: { id: 'asc' } }),
      clients: await ctx.prisma.customer.findMany({ orderBy: { id: 'asc' } }),
      orders: await ctx.prisma.shopOrder.findMany({ orderBy: { id: 'asc' } }),
      messages: await ctx.prisma.notificationOutbox.count(),
    });
    const before = await snapshot();
    const wrongLocation = s.org + '/locations/' + foreign.locationId;
    for (const base of [foreign.base, wrongLocation]) {
      await get(`${base}/appointments?from=${day}&to=${day}`).expect(404);
      await get(base + '/my-clients').expect(404);
      await get(base + '/shop/orders').expect(
        base === wrongLocation && !expected.manageShop ? 403 : 404,
      );
    }
    for (const salon of [foreign, s]) {
      const visit = salon.visits + '/' + foreign.own.id;
      const card = salon.customers + '/' + foreign.own.customerId;
      await get(visit).expect(404);
      await post(visit + '/cancel', { version: 1, reason: 'Requested' }).expect(404);
      await get(card).expect(404);
      await ctx
        .http()
        .patch(card)
        .set(actor.auth)
        .send({ version: 1, note: 'Changed' })
        .expect(404);
      await post(`${salon.orders}/${foreign.order.id}/status`, { status: 'accepted' }).expect(
        salon === s && !expected.manageShop ? 403 : 404,
      );
    }
    expect(await snapshot()).toEqual(before);
  });
});
