import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppointmentStatus } from '../src/generated/prisma/client';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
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

/** «Мои клиенты» and «Ждут места ко мне»: only what belongs to the signed-in specialist. */

const TZ = 'Europe/Warsaw';
const DAY_MS = 86_400_000;

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let ola: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
let cut: string;
let color: string;
let kasiaStaff: string;
let olaStaff: string;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

const at = (hh: number, mm = 0) => new Date(zonedToInstant(day, hh * 60 + mm, TZ)).toISOString();

async function staffMember(name: string, serviceIds: string[], at = base): Promise<string> {
  const staff = await ctx
    .http()
    .post(`${at}/staff`)
    .set(owner.auth)
    .send({ displayName: name, serviceIds })
    .expect(201);
  await ctx
    .http()
    .put(`${at}/staff/${staff.body.id}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  return staff.body.id as string;
}

async function account(email: string, staffId: string): Promise<SignedInUser> {
  const user = await signUp(ctx, email);
  await ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: user.userId } });
  return user;
}

const allow = (user: SignedInUser, permissionOverrides: Record<string, boolean>) =>
  ctx.prisma.membership.updateMany({
    where: { userId: user.userId },
    data: { permissionOverrides },
  });

const service = async (name: string) =>
  (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name, durationMinutes: 45, priceGrosze: 8000 })
      .expect(201)
  ).body.id as string;

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  cut = await service('Strzyżenie');
  color = await service('Koloryzacja');
  kasiaStaff = await staffMember('Kasia', [cut]);
  olaStaff = await staffMember('Ola', [cut, color]);
  kasia = await account('kasia@example.com', kasiaStaff);
  ola = await account('ola@example.com', olaStaff);
  day = addDays(localToday(Date.now(), TZ), 3);
});

// ── «Мои клиенты» ─────────────────────────────────────

let phones = 0;
const client = (name: string, extra: object = {}) =>
  ctx.prisma.customer.create({
    data: {
      organizationId: orgId,
      name,
      phone: `+4860000${String(1000 + phones++)}`,
      email: `${phones}@client.example.com`,
      ...extra,
    },
  });

async function visit(
  customerId: string,
  staffId: string,
  daysAgo: number,
  status: AppointmentStatus = 'completed',
  where = { locationId, serviceId: cut },
) {
  const startAt = new Date(Date.now() - daysAgo * DAY_MS);
  const endAt = new Date(startAt.getTime() + 60_000);
  return ctx.prisma.appointment.create({
    data: {
      ...where,
      staffId,
      customerId,
      status,
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 8000,
      durationMinutes: 1,
      bufferMinutes: 0,
    },
  });
}

const mine = (user: SignedInUser, query: object = {}) =>
  ctx.http().get(`${base}/my-clients`).query(query).set(user.auth);

describe('my clients', () => {
  it('counts the visits that took place with this specialist, the latest first', async () => {
    const anna = await client('Anna');
    const bob = await client('Bob');
    const last = await visit(anna.id, kasiaStaff, 5);
    await visit(anna.id, kasiaStaff, 40, 'confirmed');
    await visit(anna.id, kasiaStaff, 2, 'cancelled');
    await visit(anna.id, kasiaStaff, 3, 'no_show');
    await visit(anna.id, kasiaStaff, -4, 'confirmed');
    // Ola's visit with the same client is hers alone.
    await visit(anna.id, olaStaff, 1);
    await visit(bob.id, kasiaStaff, 1);

    const res = await mine(kasia).expect(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((c: { name: string }) => c.name)).toEqual(['Bob', 'Anna']);
    // Exactly these fields: no phone, email or money.
    expect(res.body.items[1]).toEqual({
      id: anna.id,
      name: 'Anna',
      visits: 2,
      lastVisitAt: last.startAt.toISOString(),
    });
    expect((await mine(ola).expect(200)).body).toMatchObject({
      total: 1,
      items: [{ name: 'Anna', visits: 1 }],
    });
  });

  it('leaves out cancelled-only, future-only, erased and other specialists’ clients', async () => {
    const cancelled = await client('Cancelled');
    await visit(cancelled.id, kasiaStaff, 5, 'cancelled');
    await visit((await client('Future')).id, kasiaStaff, -5, 'confirmed');
    await visit((await client('—', { anonymizedAt: new Date() })).id, kasiaStaff, 6);
    await visit((await client('Of Ola')).id, olaStaff, 7);
    expect((await mine(kasia).expect(200)).body).toEqual({ total: 0, items: [] });
    // Owners without a profile of their own have no clients of their own.
    expect((await mine(owner).expect(200)).body).toEqual({ total: 0, items: [] });
  });

  it('searches the name only: a phone, an email or a wildcard finds nobody', async () => {
    const anna = await client('Anna Łąka');
    await visit(anna.id, kasiaStaff, 5);
    await visit((await client('Bob')).id, kasiaStaff, 6);
    expect((await mine(kasia, { search: 'łąk' }).expect(200)).body).toMatchObject({
      total: 1,
      items: [{ id: anna.id }],
    });
    await allow(kasia, { viewClientContacts: true });
    for (const search of [
      anna.phone,
      anna.phone.slice(-4),
      anna.email!,
      'client.example',
      '%',
      '_',
    ])
      expect((await mine(kasia, { search }).expect(200)).body).toEqual({ total: 0, items: [] });
    // Even with the right to contacts they are read in the card, not in the list.
    expect(JSON.stringify((await mine(kasia).expect(200)).body)).not.toContain(anna.phone);
  });

  it('gives pages and refuses to choose a specialist', async () => {
    for (let i = 0; i < 5; i++) await visit((await client(`Client ${i}`)).id, kasiaStaff, i + 1);
    const first = await mine(kasia, { limit: 2 }).expect(200);
    const last = await mine(kasia, { limit: 2, offset: 4 }).expect(200);
    expect(first.body.total).toBe(5);
    expect(first.body.items.map((c: { name: string }) => c.name)).toEqual(['Client 0', 'Client 1']);
    expect(last.body.items.map((c: { name: string }) => c.name)).toEqual(['Client 4']);
    await mine(kasia, { staffId: olaStaff }).expect(400);
    await mine(kasia, { limit: 1000 }).expect(400);
  });

  it('keeps locations and organizations apart', async () => {
    const anna = await client('Anna');
    await visit(anna.id, kasiaStaff, 5);
    const second = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'Second' })
      .expect(201);
    const other = `/v1/organizations/${orgId}/locations/${second.body.id}`;
    await ctx.http().get(`${other}/my-clients`).set(kasia.auth).expect(404);
    await ctx.http().get(`${other}/waitlist/mine`).set(kasia.auth).expect(404);
    // Assigned to the second location as well: visits of the first do not leak into it.
    const membership = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: kasia.userId },
    });
    await ctx.prisma.membershipLocation.create({
      data: { membershipId: membership.id, locationId: second.body.id },
    });
    const there = await ctx.http().get(`${other}/my-clients`).set(kasia.auth).expect(200);
    expect(there.body.total).toBe(0);

    const stranger = await signUp(ctx, 'stranger@example.com');
    const foreign = await createOrgWithLocation(ctx, stranger, 'Other');
    for (const path of ['my-clients', 'waitlist/mine']) {
      await ctx.http().get(`${base}/${path}`).set(stranger.auth).expect(404);
      await ctx
        .http()
        .get(`/v1/organizations/${foreign.orgId}/locations/${locationId}/${path}`)
        .set(stranger.auth)
        .expect(404);
      await ctx.http().get(`${base}/${path}`).expect(401);
    }
  });
});

// ── «Ждут места ко мне» ───────────────────────────────

let tokens = 0;
const wait = (name: string, extra: object = {}) =>
  ctx.prisma.waitlistEntry.create({
    data: {
      locationId,
      serviceId: cut,
      staffId: kasiaStaff,
      date: new Date(`${day}T00:00:00.000Z`),
      name,
      email: `${name.split(' ')[0]!.toLowerCase()}@wait.example.com`,
      phone: '+48600111222',
      tokenHash: `token-${tokens++}`,
      ...extra,
    },
  });
const waiting = (user: SignedInUser) => ctx.http().get(`${base}/waitlist/mine`).set(user.auth);
const names = (body: { items: { firstName: string }[] }) => body.items.map((e) => e.firstName);

const take = (user: SignedInUser, waitlistEntryId: string, extra: object = {}) =>
  ctx
    .http()
    .post(`${base}/appointments`)
    .set(user.auth)
    .send({ serviceId: cut, staffId: kasiaStaff, start: at(12), waitlistEntryId, ...extra });

describe('who waits for me', () => {
  it('lists entries for the specialist and for anyone they can serve, without contacts', async () => {
    await wait('Anna Kowalska', { windowFrom: 720, windowTo: 900 });
    await wait('Bob Brown', { staffId: null });
    await wait('Celina', { staffId: null, serviceId: color });
    await wait('Dorota', { staffId: olaStaff });
    await wait('Gone', { status: 'cancelled' });
    await wait('Booked', { status: 'booked' });
    await wait('Past', { date: new Date(Date.now() - 3 * DAY_MS) });

    const res = await waiting(kasia).expect(200);
    expect(names(res.body)).toEqual(['Anna', 'Bob']);
    expect(res.body.items[0]).toMatchObject({
      serviceName: 'Strzyżenie',
      date: day,
      anyStaff: false,
      windowFrom: '12:00',
      windowTo: '15:00',
      phone: null,
      email: null,
      needsPhone: false,
    });
    expect(res.body.items[1].anyStaff).toBe(true);
    const text = JSON.stringify(res.body);
    for (const secret of ['Kowalska', '@wait', '+48600111222']) expect(text).not.toContain(secret);
    expect(names((await waiting(ola).expect(200)).body)).toEqual(['Bob', 'Celina', 'Dorota']);

    await allow(kasia, { viewClientContacts: true });
    expect((await waiting(kasia).expect(200)).body.items[0]).toMatchObject({
      phone: '+48600111222',
      email: 'anna@wait.example.com',
    });
    // The salon's whole list and removing stay with owners and managers.
    await ctx.http().get(`${base}/waitlist`).set(kasia.auth).expect(403);
    await ctx
      .http()
      .post(`${base}/waitlist/${res.body.items[0].id}/remove`)
      .set(kasia.auth)
      .expect(403);
  });

  it('shows nothing to a specialist without an active profile', async () => {
    await wait('Anna');
    await wait('Bob', { staffId: null });
    await ctx.prisma.staffMember.update({ where: { id: kasiaStaff }, data: { active: false } });
    await waiting(kasia).expect(404);
    await ctx.prisma.staffMember.update({ where: { id: kasiaStaff }, data: { userId: null } });
    expect((await waiting(kasia).expect(200)).body.items).toEqual([]);
    expect((await waiting(owner).expect(200)).body.items).toEqual([]);
  });

  it('books the client into the specialist’s own column and never returns the contacts', async () => {
    const entry = await wait('Anna Kowalska');
    const res = await take(kasia, entry.id).expect(201);
    expect(res.body).toMatchObject({
      staff: { id: kasiaStaff },
      customer: { name: 'Anna Kowalska', phone: null, email: null },
    });
    const saved = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: res.body.id },
      include: { customer: true },
    });
    expect(saved.customer).toMatchObject({
      phone: '+48600111222',
      email: 'anna@wait.example.com',
    });
    expect((await waiting(kasia).expect(200)).body.items).toEqual([]);
    expectError(
      (await take(kasia, entry.id, { start: at(14) }).expect(409)).body,
      'WAITLIST_CHANGED',
    );
    expect(await ctx.prisma.appointment.count()).toBe(1);
  });

  it('keeps to the service, day and hours the client asked for', async () => {
    const entry = await wait('Anna', { windowFrom: 720, windowTo: 780 });
    for (const start of [at(11), at(12, 30), new Date(Date.parse(at(12)) + DAY_MS).toISOString()])
      expectError((await take(kasia, entry.id, { start }).expect(400)).body, 'WAITLIST_TIME');
    const colorEntry = await wait('Bob', { staffId: null, serviceId: color });
    expectError((await take(kasia, colorEntry.id).expect(400)).body, 'WAITLIST_TIME');
    const noPhone = await wait('Celina', { phone: null });
    expectError((await take(kasia, noPhone.id).expect(400)).body, 'PHONE_REQUIRED');
    expect((await waiting(kasia).expect(200)).body.items).toHaveLength(2);
    expect(await ctx.prisma.appointment.count()).toBe(0);
    await take(kasia, entry.id, { start: at(12) }).expect(201);
  });

  it('refuses other people’s entries and columns, an open offer and a missing right', async () => {
    const olas = await wait('Dorota', { staffId: olaStaff });
    const any = await wait('Bob', { staffId: null });
    const offered = await wait('Ewa', { status: 'offered' });
    await take(kasia, olas.id).expect(404);
    await take(kasia, any.id, { staffId: olaStaff }).expect(403);
    await allow(kasia, { manageAllAppointments: true });
    // The right to everyone's calendar does not open everyone's waiting clients.
    await take(kasia, any.id, { staffId: olaStaff }).expect(404);
    await take(kasia, olas.id, { staffId: olaStaff }).expect(404);
    expectError((await take(kasia, offered.id).expect(409)).body, 'WAITLIST_CHANGED');
    await allow(kasia, { createOwnAppointments: false });
    await take(kasia, any.id).expect(403);
    // Seeing who waits needs no right to book.
    expect(names((await waiting(kasia).expect(200)).body)).toEqual(['Bob', 'Ewa']);
    // One client only, by one of the three ways.
    await take(ola, any.id, { customerId: any.id }).expect(400);
  });

  it('gives a client waiting for anyone to one of two specialists', async () => {
    const any = await wait('Bob', { staffId: null });
    const answers = await Promise.all([
      take(kasia, any.id),
      take(ola, any.id, { staffId: olaStaff }),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ctx.prisma.appointment.count()).toBe(1);
  });
});
