import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lastVisitSchema } from '../src/booking/booking.responses';
import type { AppointmentStatus } from '../src/generated/prisma/client';
import type { PermissionMap } from '../src/organizations/permissions';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser, manager: SignedInUser, reception: SignedInUser, specialist: SignedInUser;
let orgId: string, locationId: string, base: string, memberId: string, customerId: string;
let mine: string, other: string, serviceId: string;
const both = { viewClientHistory: true, viewClientNotes: true };
const wishes = { mood: 'quiet', drink: 'tea', note: 'Bez cukru' };
const at = (day: number) => new Date(Date.UTC(2025, 0, day, 23, 30));

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  manager = await signUp(ctx, 'manager@example.com');
  reception = await signUp(ctx, 'reception@example.com');
  specialist = await signUp(ctx, 'specialist@example.com');
});
afterAll(async () => {
  await ctx.app.close();
});

let sequence = 0;
beforeEach(async () => {
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio ' + ++sequence));
  base = '/v1/organizations/' + orgId + '/locations/' + locationId;
  for (const actor of [manager, reception, specialist]) {
    const member = await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        role: actor === manager ? 'manager' : 'staff',
        staffAccess: actor === reception ? 'reception' : 'specialist',
        userId: actor.userId,
        locations: { create: { locationId } },
      },
    });
    if (actor === specialist) memberId = member.id;
  }
  mine = (
    await ctx.prisma.staffMember.create({
      data: { locationId, displayName: 'Ola', userId: specialist.userId },
    })
  ).id;
  other = (await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Ewa' } })).id;
  serviceId = (
    await ctx.prisma.service.create({
      data: { locationId, name: 'Fale', durationMinutes: 30, priceGrosze: 8000 },
    })
  ).id;
  customerId = (
    await ctx.prisma.customer.create({
      data: {
        organizationId: orgId,
        name: 'Iga',
        phone: '+48600111222',
        note: 'Private card',
        wishMood: 'quiet',
        wishDrink: 'tea',
        wishNote: wishes.note,
      },
    })
  ).id;
});

function visit(
  day: number,
  staffId = mine,
  status: AppointmentStatus = 'completed',
  note: string | null = null,
) {
  const endAt = new Date(+at(day) + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      customerId,
      serviceId,
      source: 'manual',
      status,
      note,
      startAt: at(day),
      endAt,
      blockedUntil: endAt,
      durationMinutes: 30,
      bufferMinutes: 0,
      priceGrosze: 8000,
      wishNote: 'One visit only',
    },
  });
}
const allow = (permissionOverrides: PermissionMap) =>
  ctx.prisma.membership.update({ where: { id: memberId }, data: { permissionOverrides } });
const last = (id: string, user = specialist, path = base) =>
  ctx
    .http()
    .get(path + '/appointments/' + id + '/last-visit')
    .set(user.auth);
const edit = (id: string, note: string | null, version = 1, user = specialist, path = base) =>
  ctx
    .http()
    .put(path + '/appointments/' + id + '/note')
    .set(user.auth)
    .send({ note, version });

describe('last visit', () => {
  it('uses the previous completed visit, its local day and products, and only earlier gaps', async () => {
    const first = await visit(1);
    await visit(11);
    const previous = await visit(25, other, 'completed', 'Końcówki');
    const product = await ctx.prisma.product.create({
      data: { locationId, name: 'Krem', priceGrosze: 3000 },
    });
    await ctx.prisma.visitUsedProduct.create({
      data: { appointmentId: previous.id, productId: product.id },
    });
    await visit(26, mine, 'cancelled');
    await visit(27, mine, 'no_show');
    await visit(28, mine, 'confirmed');
    const different = await visit(29);
    await ctx.prisma.appointment.update({
      where: { id: different.id },
      data: { customer: { create: { organizationId: orgId, name: 'Ada', phone: '+48600111333' } } },
    });
    const current = await visit(30);
    await visit(31);
    await allow(both);
    expect((await last(first.id).expect(200)).body).toEqual({ lastVisit: null });
    for (const actor of [owner, manager, reception, specialist]) {
      const { body } = await last(current.id, actor).expect(200);
      expect(lastVisitSchema.parse(body)).toEqual({
        lastVisit: {
          start: at(25).toISOString(),
          date: '2025-01-26',
          service: { id: serviceId, name: 'Fale' },
          staff: { id: other, displayName: 'Ewa' },
          note: 'Końcówki',
          usedProducts: [{ id: product.id, name: 'Krem' }],
          rhythmDays: 12,
          wishes,
        },
      });
    }
  });

  it('scopes the entire summary to own visits until both permissions are granted', async () => {
    const hidden = await visit(1, other, 'completed', 'Secret');
    const own = await visit(6, mine, 'completed', 'Own');
    await visit(12, other, 'completed', 'Secret');
    const current = await visit(14, mine, 'confirmed');
    for (const overrides of [{}, { viewClientHistory: true }, { viewClientNotes: true }]) {
      await allow({ ...overrides, manageAllAppointments: true });
      expect((await last(own.id).expect(200)).body).toEqual({ lastVisit: null });
      const { body } = await last(current.id).expect(200);
      expect(body.lastVisit).toMatchObject({
        note: 'Own',
        staff: { id: mine },
        rhythmDays: null,
        usedProducts: [],
        wishes: overrides.viewClientNotes ? wishes : null,
      });
      expect(
        (
          await ctx
            .http()
            .get(base + '/appointments/' + hidden.id)
            .set(specialist.auth)
            .expect(200)
        ).body.note,
      ).toBeNull();
      await last(hidden.id).expect(403);
      await edit(hidden.id, 'Replace').expect(403);
    }
    await allow(both);
    await last(hidden.id).expect(403);
    await edit(hidden.id, 'Replace').expect(403);
    await allow({ ...both, manageAllAppointments: true });
    await edit(hidden.id, 'Replace').expect(403);
    await allow({ ...both, manageAllAppointments: true, editClientNotes: true });
    await edit(hidden.id, 'Replace').expect(200);
    await allow({ manageAllAppointments: true });
    const corrected = await ctx
      .http()
      .post(base + '/appointments/' + hidden.id + '/status')
      .set(specialist.auth)
      .send({ version: 2, status: 'no_show' })
      .expect(200);
    expect(corrected.body.note).toBeNull();
    await allow({ changeOwnAppointments: false });
    await edit(own.id, 'Replace').expect(403);
  });

  it('isolates locations and organizations and checks membership again on each request', async () => {
    const current = await visit(9);
    const second = (
      await ctx
        .http()
        .post('/v1/organizations/' + orgId + '/locations')
        .set(owner.auth)
        .send({ ...LOCATION, name: 'Studio West' })
        .expect(201)
    ).body.id;
    const branch = '/v1/organizations/' + orgId + '/locations/' + second;
    const staff = await ctx.prisma.staffMember.create({
      data: { locationId: second, displayName: 'Ina' },
    });
    const service = await ctx.prisma.service.create({
      data: { locationId: second, name: 'Loki', durationMinutes: 30, priceGrosze: 8000 },
    });
    const previous = await visit(8);
    await ctx.prisma.appointment.update({
      where: { id: previous.id },
      data: { locationId: second, staffId: staff.id, serviceId: service.id },
    });
    expect((await last(current.id, owner).expect(200)).body).toEqual({ lastVisit: null });
    await last(previous.id, owner).expect(404);
    await edit(previous.id, 'Other', 1, owner).expect(404);
    await last(previous.id, manager, branch).expect(404);
    await edit(previous.id, 'Other', 1, manager, branch).expect(404);
    const stranger = await signUp(ctx, 'outsider@example.com');
    await createOrgWithLocation(ctx, stranger, 'Outside');
    for (const user of [stranger, specialist]) {
      if (user === specialist) await ctx.prisma.membership.delete({ where: { id: memberId } });
      await last(current.id, user).expect(404);
      await edit(current.id, 'Denied', 1, user).expect(404);
    }
    expect(await ctx.prisma.appointmentEvent.count({ where: { appointmentId: current.id } })).toBe(
      0,
    );
  });
});

describe('visit note', () => {
  it('updates, reads back and clears the note without writing either text to history', async () => {
    const { id } = await visit(2, mine, 'completed', 'Before');
    const next = await visit(4);
    let version = 1;
    for (const actor of [owner, manager, reception, specialist]) {
      const note = 'Changed ' + version;
      const { body } = await edit(id, '  ' + note + '  ', version, actor).expect(200);
      version++;
      expect(body).toMatchObject({
        note,
        version,
        paymentNote: null,
        wishes: { note: 'One visit only' },
      });
      expect((await last(next.id).expect(200)).body.lastVisit.note).toBe(note);
      expect(body.history).toHaveLength(version - 1);
      expect(body.history.at(-1)).toMatchObject({ type: 'visit_note', actor: 'staff', data: null });
    }
    await edit(id, 'Changed 4', version).expect(200);
    expect((await edit(id, null, version).expect(200)).body).toMatchObject({
      note: null,
      version: 6,
    });
    const events = await ctx.prisma.appointmentEvent.findMany({
      where: { appointmentId: id },
      orderBy: { id: 'asc' },
    });
    expect(events.map((e) => e.actorUserId)).toEqual(
      [owner, manager, reception, specialist, specialist].map((u) => u.userId),
    );
    expect(events.every((e) => e.data === null)).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/Before|Changed/);
  });

  it('accepts one concurrent change, rejects stale retries and validates the input', async () => {
    const { id } = await visit(3);
    await edit(id, 'x'.repeat(501)).expect(400);
    await edit(id, 'Bad version', 0).expect(400);
    const results = await Promise.all([edit(id, 'A'), edit(id, 'B')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!.body;
    expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
    expectError((await edit(id, winner.note).expect(409)).body, 'VERSION_CONFLICT');
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } })).toMatchObject({
      note: winner.note,
      version: 2,
    });
    expect(await ctx.prisma.appointmentEvent.count({ where: { appointmentId: id } })).toBe(1);
    expect((await edit(id, '   ', 2).expect(200)).body.note).toBeNull();
  });

  it('rejects unfinished visits and cannot restore erased personal data', async () => {
    for (const [day, status] of (['confirmed', 'no_show', 'cancelled'] as const).entries()) {
      const { id } = await visit(day, mine, status);
      expectError((await edit(id, 'No').expect(409)).body, 'NOT_COMPLETED');
    }
    const previous = await visit(7);
    const current = await visit(8);
    await ctx
      .http()
      .post('/v1/organizations/' + orgId + '/customers/' + customerId + '/anonymize')
      .set(owner.auth)
      .send({ version: 1 })
      .expect(200);
    expect((await last(current.id, owner).expect(200)).body).toEqual({ lastVisit: null });
    expectError((await edit(previous.id, 'No', 1, owner).expect(409)).body, 'CUSTOMER_ANONYMIZED');
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: previous.id } })).note,
    ).toBeNull();
  });

  it('keeps the shift settled but returns the current appointment version', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'reminder' },
    });
    const { id } = await visit(4);
    await ctx.prisma.appointment.update({
      where: { id },
      data: { paidAt: at(5), paymentMethod: 'cash' },
    });
    const date = '2025-01-05';
    const path = base + '/reports/settlement';
    const day = async () =>
      (await ctx.http().get(path).set(specialist.auth).query({ date }).expect(200)).body.staff[0];
    const { snapshot } = await day();
    await ctx
      .http()
      .put(path)
      .set(specialist.auth)
      .send({ date, staffId: mine, snapshot })
      .expect(200);
    await edit(id, 'After payment').expect(200);
    expect(await day()).toMatchObject({ snapshot, settled: true, visits: [{ id, version: 2 }] });
  });
});
