import { lockStaff } from '../src/booking/appointment-writer';
import { AvailabilityService } from '../src/scheduling/availability.service';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, isoWeekday, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let base: string;
let orgId: string;
let locationId: string;

/** A fixed future Monday: far from "now", so lead time never interferes. */
const MONDAY = '2027-01-04';

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = org.orgId;
  locationId = org.locationId;
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
});

const haircut = {
  name: 'Strzyżenie męskie',
  durationMinutes: 45,
  bufferMinutes: 15,
  priceGrosze: 8000,
};

async function setupStaff(
  hours: { weekday: number; intervals: { start: string; end: string }[] }[],
) {
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send(haircut)
    .expect(201);
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  await ctx
    .http()
    .put(`${base}/staff/${staff.body.id}/working-hours`)
    .set(owner.auth)
    .send({ days: hours })
    .expect(200);
  return { serviceId: service.body.id as string, staffId: staff.body.id as string };
}

const availability = (serviceId: string, from: string, to = from, staffId?: string) =>
  ctx
    .http()
    .get(`${base}/availability`)
    .query({ serviceId, from, to, ...(staffId ? { staffId } : {}) })
    .set(owner.auth);

describe('services', () => {
  it('creates, lists and updates with optimistic locking', async () => {
    const created = await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send(haircut)
      .expect(201);
    expect(created.body).toMatchObject({ ...haircut, active: true, version: 1 });

    const updated = await ctx
      .http()
      .patch(`${base}/services/${created.body.id}`)
      .set(owner.auth)
      .send({ version: 1, priceGrosze: 9000 })
      .expect(200);
    expect(updated.body).toMatchObject({ priceGrosze: 9000, version: 2 });

    const stale = await ctx
      .http()
      .patch(`${base}/services/${created.body.id}`)
      .set(owner.auth)
      .send({ version: 1, priceGrosze: 1 })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');

    const list = await ctx.http().get(`${base}/services`).set(owner.auth).expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('rejects durations that are not in 5-minute steps and negative prices', async () => {
    const res = await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'X', durationMinutes: 42, priceGrosze: -1 })
      .expect(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['durationMinutes', 'priceGrosze']));
  });
});

describe('staff and working hours', () => {
  it('stores weekly hours with breaks and returns them in local time', async () => {
    const { staffId } = await setupStaff([
      {
        weekday: 1,
        intervals: [
          { start: '09:00', end: '13:00' },
          { start: '14:00', end: '18:00' },
        ],
      },
    ]);
    const res = await ctx
      .http()
      .get(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .expect(200);
    expect(res.body).toMatchObject({
      timezone: 'Europe/Warsaw',
      weekly: [
        {
          weekday: 1,
          intervals: [
            { start: '09:00', end: '13:00' },
            { start: '14:00', end: '18:00' },
          ],
        },
      ],
    });
  });

  it('rejects overlapping intervals and end before start', async () => {
    const { staffId } = await setupStaff([]);
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({
        days: [
          {
            weekday: 1,
            intervals: [
              { start: '09:00', end: '13:00' },
              { start: '12:00', end: '15:00' },
            ],
          },
        ],
      })
      .expect(400);
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({ days: [{ weekday: 1, intervals: [{ start: '18:00', end: '09:00' }] }] })
      .expect(400);
  });

  it('replaces the services a staff member performs', async () => {
    const { staffId } = await setupStaff([]);
    const beard = await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Broda', durationMinutes: 30, priceGrosze: 5000 })
      .expect(201);
    const res = await ctx
      .http()
      .put(`${base}/staff/${staffId}/services`)
      .set(owner.auth)
      .send({ serviceIds: [beard.body.id] })
      .expect(200);
    expect(res.body.serviceIds).toEqual([beard.body.id]);
  });
});

describe('availability', () => {
  it('computes slots from hours, breaks, service length and buffer', async () => {
    const { serviceId } = await setupStaff([
      {
        weekday: 1,
        intervals: [
          { start: '09:00', end: '11:00' },
          { start: '12:00', end: '13:00' },
        ],
      },
    ]);
    const res = await availability(serviceId, MONDAY).expect(200);
    expect(res.body.timezone).toBe('Europe/Warsaw');
    // 45 min + 15 min buffer, 15 min step: 09:00–11:00 gives 09:00…10:00; 12:00–13:00 gives 12:00.
    expect(res.body.slots.map((s: { time: string }) => s.time)).toEqual([
      '09:00',
      '09:15',
      '09:30',
      '09:45',
      '10:00',
      '12:00',
    ]);
    expect(res.body.slots[0].start).toBe('2027-01-04T08:00:00.000Z');
  });

  it('time off removes slots; special hours replace the weekly hours', async () => {
    const { serviceId, staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '12:00' }] },
    ]);
    await ctx
      .http()
      .post(`${base}/staff/${staffId}/time-off`)
      .set(owner.auth)
      .send({ start: `${MONDAY}T09:00`, end: `${MONDAY}T10:00`, note: 'Lekarz' })
      .expect(201);
    let times = (await availability(serviceId, MONDAY)).body.slots.map(
      (s: { time: string }) => s.time,
    );
    expect(times[0]).toBe('10:00');

    const nextMonday = addDays(MONDAY, 7);
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours/overrides/${nextMonday}`)
      .set(owner.auth)
      .send({ intervals: [{ start: '16:00', end: '17:00' }] })
      .expect(200);
    times = (await availability(serviceId, nextMonday)).body.slots.map(
      (s: { time: string }) => s.time,
    );
    expect(times).toEqual(['16:00']);

    await ctx
      .http()
      .delete(`${base}/staff/${staffId}/working-hours/overrides/${nextMonday}`)
      .set(owner.auth)
      .expect(204);
    times = (await availability(serviceId, nextMonday)).body.slots.map(
      (s: { time: string }) => s.time,
    );
    expect(times[0]).toBe('09:00');
  });

  it('a deactivated staff member or service has no availability', async () => {
    const { serviceId, staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '12:00' }] },
    ]);
    await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(owner.auth)
      .send({ version: 1, active: false })
      .expect(200);
    expect((await availability(serviceId, MONDAY)).body.slots).toEqual([]);

    await ctx
      .http()
      .patch(`${base}/services/${serviceId}`)
      .set(owner.auth)
      .send({ version: 1, active: false })
      .expect(200);
    await availability(serviceId, MONDAY).expect(404);
  });

  it('rejects ranges longer than 31 days and a staff member who does not offer the service', async () => {
    const { serviceId } = await setupStaff([]);
    const long = await availability(serviceId, MONDAY, addDays(MONDAY, 31)).expect(400);
    expectError(long.body, 'VALIDATION_ERROR');
    const other = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ola' })
      .expect(201);
    const mismatch = await availability(serviceId, MONDAY, MONDAY, other.body.id).expect(400);
    expectError(mismatch.body, 'STAFF_SERVICE_MISMATCH');
  });
});

describe('public booking page', () => {
  async function enableBooking(extra: Record<string, unknown> = {}) {
    const current = await ctx.http().get(base).set(owner.auth).expect(200);
    return ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: current.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS, ...extra })
      .expect(200);
  }

  it('is hidden until online booking is switched on', async () => {
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(404);
    await enableBooking();
    await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(200);
  });

  it('shows only bookable services and never internal details', async () => {
    const { serviceId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] },
    ]);
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Nobody does this', durationMinutes: 30, priceGrosze: 100 })
      .expect(201);
    const { body: loc } = await enableBooking();

    const res = await ctx.http().get(`/v1/public/locations/${loc.slug}`).expect(200);
    expect(res.body.services.map((s: { id: string }) => s.id)).toEqual([serviceId]);
    expect(res.body.services[0]).not.toHaveProperty('bufferMinutes');
    expect(res.body.staff[0]).toEqual({
      id: expect.any(String),
      // Owner 02.01.2027: the link to the specialist's page.
      handle: 'kasia',
      displayName: 'Kasia',
      bio: null,
      // QA 30.11 (B14): made without languages — the salon's own (Polish).
      languages: ['pl'],
      specialties: [],
      skills: [],
      customSpecialty: null,
      serviceIds: [serviceId],
      // Tasks 62, 70: the specialist's price and duration of each service (here the service's).
      prices: [
        {
          serviceId,
          priceGrosze: res.body.services[0].priceGrosze,
          durationMinutes: res.body.services[0].durationMinutes,
        },
      ],
      photoUrl: null,
      // Task 384: no stars while the salon does not collect reviews.
      rating: null,
      reviewCount: 0,
    });
    expect(res.body).not.toHaveProperty('organizationId');
  });

  it('applies the booking horizon and minimum lead time', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const allDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '00:00', end: '24:00' }],
    }));
    const { serviceId } = await setupStaff(allDays);
    const { body: loc } = await enableBooking({ bookingHorizonDays: 7, minLeadMinutes: 24 * 60 });
    const get = (from: string, to: string) =>
      ctx
        .http()
        .get(`/v1/public/locations/${loc.slug}/availability`)
        .query({ serviceId, from, to })
        .expect(200);

    // Beyond the 7-day horizon: nothing.
    expect((await get(addDays(today, 9), addDays(today, 10))).body.slots).toEqual([]);
    // Today: nothing, because of the 24-hour minimum lead time.
    expect((await get(today, today)).body.slots).toEqual([]);
    // In 3 days: available all day.
    const inThreeDays = addDays(today, 3);
    const slots = (await get(inThreeDays, inThreeDays)).body.slots;
    expect(slots.length).toBeGreaterThan(10);
    expect(isoWeekday(inThreeDays)).toBeGreaterThan(0);
  });
});

describe('spoken languages', () => {
  const enable = async (extra: Record<string, unknown>) => {
    const current = await ctx.http().get(base).set(owner.auth).expect(200);
    return ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: current.body.version, ...extra });
  };

  it('the salon and each staff member keep their languages; the booking page shows them', async () => {
    const { staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] },
    ]);
    const loc = await enable({
      onlineBookingEnabled: true,
      ...LEGAL_TEXTS,
      languages: ['pl', 'uk', 'ru', 'uk'],
    });
    expect(loc.status).toBe(200);
    // Repeats are dropped, the salon's order is kept.
    expect(loc.body.languages).toEqual(['pl', 'uk', 'ru']);

    const staff = await ctx.http().get(`${base}/staff/${staffId}`).set(owner.auth).expect(200);
    // QA 30.11 (B14): made without languages — the salon's default locale.
    expect(staff.body.languages).toEqual(['pl']);
    const updated = await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(owner.auth)
      .send({ version: staff.body.version, languages: ['be', 'ru', 'pl'] })
      .expect(200);
    expect(updated.body.languages).toEqual(['be', 'ru', 'pl']);

    const created = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Oksana', languages: ['uk', 'en'] })
      .expect(201);
    expect(created.body.languages).toEqual(['uk', 'en']);

    const page = await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(200);
    // Owner 01.01.2027: what the bookable specialists speak (Oksana does no service yet), not the
    // salon's own old list.
    expect(page.body.languages).toEqual(['pl', 'ru', 'be']);
    expect(page.body.staff).toEqual([
      expect.objectContaining({ id: staffId, languages: ['be', 'ru', 'pl'] }),
    ]);

    // While nobody has chosen a language, the salon's own old list still counts.
    await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(owner.auth)
      .send({ version: updated.body.version, languages: [] })
      .expect(200);
    const old = await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(200);
    expect(old.body.languages).toEqual(['pl', 'uk', 'ru']);

    // An empty list clears them.
    const cleared = await enable({ languages: [] });
    expect(cleared.body.languages).toEqual([]);
  });

  it('rejects unknown languages', async () => {
    const res = await enable({ languages: ['pl', 'xx'] });
    expect(res.status).toBe(400);
    expectError(res.body, 'VALIDATION_ERROR');
    const bad = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'X', languages: 'pl' })
      .expect(400);
    expectError(bad.body, 'VALIDATION_ERROR');
    const more = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Lan', languages: ['vi', 'de', 'zh'] })
      .expect(201);
    expect(more.body.languages).toEqual(['vi', 'de', 'zh']);
  });

  it('staff cannot change the salon languages', async () => {
    const member = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    const current = await ctx.http().get(base).set(member.auth).expect(200);
    await ctx
      .http()
      .patch(base)
      .set(member.auth)
      .send({ version: current.body.version, languages: ['en'] })
      .expect(403);
  });
});

describe('staff specialties (task 11a, part 3)', () => {
  it('keeps the specialties and the salon’s own words; the booking page shows them', async () => {
    const { staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] },
    ]);
    const staff = await ctx.http().get(`${base}/staff/${staffId}`).set(owner.auth).expect(200);
    expect(staff.body.specialties).toEqual([]);
    expect(staff.body.customSpecialty).toBeNull();

    // Repeats are dropped, the order is kept; the text is trimmed.
    const updated = await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(owner.auth)
      .send({
        version: staff.body.version,
        specialties: ['barber', 'hairdresser', 'barber'],
        customSpecialty: '  Trycholog  ',
      })
      .expect(200);
    expect(updated.body.specialties).toEqual(['barber', 'hairdresser']);
    expect(updated.body.customSpecialty).toBe('Trycholog');

    const created = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ola', specialties: ['nails', 'brows_lashes'] })
      .expect(201);
    expect(created.body.specialties).toEqual(['nails', 'brows_lashes']);
    expect(created.body.customSpecialty).toBeNull();

    const current = await ctx.http().get(base).set(owner.auth).expect(200);
    const loc = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: current.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    const page = await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(200);
    expect(page.body.staff).toEqual([
      expect.objectContaining({
        id: staffId,
        specialties: ['barber', 'hairdresser'],
        customSpecialty: 'Trycholog',
      }),
    ]);

    // An empty text and an empty list clear them.
    const cleared = await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(owner.auth)
      .send({ version: updated.body.version, specialties: [], customSpecialty: '   ' })
      .expect(200);
    expect(cleared.body.specialties).toEqual([]);
    expect(cleared.body.customSpecialty).toBeNull();
  });

  it('rejects unknown specialties and too long own words', async () => {
    const unknown = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'X', specialties: ['plumber'] })
      .expect(400);
    expectError(unknown.body, 'VALIDATION_ERROR');
    const long = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'X', customSpecialty: 'x'.repeat(41) })
      .expect(400);
    expectError(long.body, 'VALIDATION_ERROR');
  });

  it('a specialist cannot change specialties, not even their own', async () => {
    const { staffId } = await setupStaff([]);
    const member = await signUp(ctx, 'specialist@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: staffId },
      data: { userId: member.userId },
    });
    const staff = await ctx.http().get(`${base}/staff/${staffId}`).set(member.auth).expect(200);
    await ctx
      .http()
      .patch(`${base}/staff/${staffId}`)
      .set(member.auth)
      .send({ version: staff.body.version, specialties: ['massage'] })
      .expect(403);
  });
});

describe('staff skills (owner 02.01.2027)', () => {
  const change = (staffId: string, auth: Record<string, string>, body: object) =>
    ctx.http().patch(`${base}/staff/${staffId}`).set(auth).send(body);

  it('kept with the same right as specialties, and public', async () => {
    const { staffId } = await setupStaff([]);
    const staff = await ctx.http().get(`${base}/staff/${staffId}`).set(owner.auth).expect(200);
    expect(staff.body.skills).toEqual([]);
    const updated = await change(staffId, owner.auth, {
      version: staff.body.version,
      skills: ['fade', 'curly_hair', 'fade'],
    }).expect(200);
    // Repeats are dropped; the order is always that of the list.
    expect(updated.body.skills).toEqual(['curly_hair', 'fade']);
    // A change of something else leaves them.
    const other = await change(staffId, owner.auth, {
      version: updated.body.version,
      specialties: ['barber'],
    }).expect(200);
    expect(other.body.skills).toEqual(['curly_hair', 'fade']);
    const created = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ola', skills: ['nail_art'] })
      .expect(201);
    expect(created.body.skills).toEqual(['nail_art']);
    const unknown = await change(staffId, owner.auth, {
      version: other.body.version,
      skills: ['magic'],
    }).expect(400);
    expectError(unknown.body, 'VALIDATION_ERROR');

    const current = await ctx.http().get(base).set(owner.auth).expect(200);
    const loc = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: current.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    const page = await ctx.http().get(`/v1/public/locations/${loc.body.slug}`).expect(200);
    expect(page.body.staff[0]).toMatchObject({ id: staffId, skills: ['curly_hair', 'fade'] });

    const member = await signUp(ctx, 'skilled@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: staffId },
      data: { userId: member.userId },
    });
    await change(staffId, member.auth, { version: other.body.version, skills: ['blonde'] }).expect(
      403,
    );
  });
});

describe('salon profile on the booking page', () => {
  const patch = async (extra: Record<string, unknown>, auth = owner.auth) => {
    const current = await ctx.http().get(base).set(auth).expect(200);
    return ctx
      .http()
      .patch(base)
      .set(auth)
      .send({ version: current.body.version, ...extra });
  };

  it('keeps the description; an empty text removes it', async () => {
    const res = await patch({
      onlineBookingEnabled: true,
      ...LEGAL_TEXTS,
      description: '  Barbershop na Mokotowie. Kawa gratis.  ',
    });
    expect(res.status).toBe(200);
    expect(res.body.description).toBe('Barbershop na Mokotowie. Kawa gratis.');
    const page = await ctx.http().get(`/v1/public/locations/${res.body.slug}`).expect(200);
    expect(page.body.description).toBe('Barbershop na Mokotowie. Kawa gratis.');

    const cleared = await patch({ description: '   ' });
    expect(cleared.body.description).toBeNull();
    const again = await ctx.http().get(`/v1/public/locations/${res.body.slug}`).expect(200);
    expect(again.body.description).toBeNull();
  });

  it('rejects a description longer than 1000 characters', async () => {
    const res = await patch({ description: 'x'.repeat(1001) });
    expect(res.status).toBe(400);
    expectError(res.body, 'VALIDATION_ERROR');
  });

  it('staff cannot change the description', async () => {
    const member = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    const res = await patch({ description: 'Hacked' }, member.auth);
    expect(res.status).toBe(403);
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(loc.body.description).toBeNull();
  });

  it('opening hours merge the weekly hours of everyone who takes bookings', async () => {
    const { serviceId } = await setupStaff([
      {
        weekday: 1,
        intervals: [
          { start: '09:00', end: '13:00' },
          { start: '14:00', end: '17:00' },
        ],
      },
      { weekday: 6, intervals: [{ start: '10:00', end: '14:00' }] },
    ]);
    const second = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ola', serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${second.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [
          {
            weekday: 1,
            intervals: [
              { start: '12:00', end: '14:00' },
              { start: '18:00', end: '20:00' },
            ],
          },
          { weekday: 2, intervals: [{ start: '08:00', end: '16:00' }] },
        ],
      })
      .expect(200);
    // Not shown to clients (no services), so their hours do not count.
    const hidden = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Admin' })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${hidden.body.id}/working-hours`)
      .set(owner.auth)
      .send({ days: [{ weekday: 7, intervals: [{ start: '10:00', end: '12:00' }] }] })
      .expect(200);

    const { body: loc } = await patch({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
    const page = await ctx.http().get(`/v1/public/locations/${loc.slug}`).expect(200);
    expect(page.body.openingHours).toEqual([
      {
        weekday: 1,
        intervals: [
          { start: '09:00', end: '17:00' },
          { start: '18:00', end: '20:00' },
        ],
      },
      { weekday: 2, intervals: [{ start: '08:00', end: '16:00' }] },
      { weekday: 3, intervals: [] },
      { weekday: 4, intervals: [] },
      { weekday: 5, intervals: [] },
      { weekday: 6, intervals: [{ start: '10:00', end: '14:00' }] },
      { weekday: 7, intervals: [] },
    ]);
  });

  it('today’s hours include special days, vacations and salon-wide blocks (task 362)', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const every = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '09:00', end: '17:00' }],
    }));
    const { serviceId, staffId: kasia } = await setupStaff(every);
    const ola = (
      await ctx
        .http()
        .post(`${base}/staff`)
        .set(owner.auth)
        .send({ displayName: 'Ola', serviceIds: [serviceId] })
        .expect(201)
    ).body.id as string;
    await ctx
      .http()
      .put(`${base}/staff/${ola}/working-hours`)
      .set(owner.auth)
      .send({ days: every })
      .expect(200);
    const { body: loc } = await patch({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
    const page = async () =>
      (await ctx.http().get(`/v1/public/locations/${loc.slug}`).expect(200)).body.todayHours;

    expect(await page()).toEqual({ date: today, intervals: [{ start: '09:00', end: '17:00' }] });

    // Kasia works longer today ("Dzień specjalny"), Ola is on vacation the whole day.
    await ctx
      .http()
      .put(`${base}/staff/${kasia}/working-hours/overrides/${today}`)
      .set(owner.auth)
      .send({ intervals: [{ start: '12:00', end: '20:00' }] })
      .expect(200);
    await ctx.prisma.timeOff.create({
      data: {
        staffId: ola,
        startsAt: new Date(zonedToInstant(today, 0, 'Europe/Warsaw')),
        endsAt: new Date(zonedToInstant(addDays(today, 1), 0, 'Europe/Warsaw')),
      },
    });
    expect((await page()).intervals).toEqual([{ start: '12:00', end: '20:00' }]);

    // A salon-wide block (no specialist) closes the salon; a specialist's own block does not.
    await ctx.prisma.timeBlock.createMany({
      data: [
        {
          locationId,
          startAt: new Date(zonedToInstant(today, 14 * 60, 'Europe/Warsaw')),
          endAt: new Date(zonedToInstant(today, 15 * 60, 'Europe/Warsaw')),
          reason: 'Szkolenie',
        },
        {
          locationId,
          staffId: kasia,
          startAt: new Date(zonedToInstant(today, 18 * 60, 'Europe/Warsaw')),
          endAt: new Date(zonedToInstant(today, 19 * 60, 'Europe/Warsaw')),
        },
      ],
    });
    expect((await page()).intervals).toEqual([
      { start: '12:00', end: '14:00' },
      { start: '15:00', end: '20:00' },
    ]);
    // The weekly table stays as it is.
    expect(
      (await ctx.http().get(`/v1/public/locations/${loc.slug}`).expect(200)).body.openingHours[0],
    ).toEqual({ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] });
  });

  it('a salon without a team shows every day closed', async () => {
    const { body: loc } = await patch({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
    const page = await ctx.http().get(`/v1/public/locations/${loc.slug}`).expect(200);
    expect(page.body.openingHours).toHaveLength(7);
    expect(
      page.body.openingHours.every((d: { intervals: unknown[] }) => d.intervals.length === 0),
    ).toBe(true);
    expect(page.body.description).toBeNull();
    expect(page.body.todayHours.intervals).toEqual([]);
  });
});

describe('permissions', () => {
  it('staff can read the schedule but not change it', async () => {
    const { serviceId, staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '12:00' }] },
    ]);
    const member = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.http().get(`${base}/staff/${staffId}/working-hours`).set(member.auth).expect(200);
    await availability(serviceId, MONDAY).set(member.auth).expect(200);
    const res = await ctx
      .http()
      .post(`${base}/services`)
      .set(member.auth)
      .send({ name: 'X', durationMinutes: 30, priceGrosze: 100 })
      .expect(403);
    expectError(res.body, 'FORBIDDEN');
    await ctx
      .http()
      .post(`${base}/staff/${staffId}/time-off`)
      .set(member.auth)
      .send({ start: `${MONDAY}T09:00`, end: `${MONDAY}T10:00` })
      .expect(403);
  });

  it('a manager of another location cannot see this one', async () => {
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ name: 'Wola', addressLine: 'ul. Wolska 1', city: 'Warszawa', postalCode: '01-001' })
      .expect(201);
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId: other.body.id }] },
      },
    });
    await ctx.http().get(`${base}/services`).set(manager.auth).expect(404);
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations/${other.body.id}/services`)
      .set(manager.auth)
      .send(haircut)
      .expect(201);
  });
});

describe('database integrity rules', () => {
  it('the database itself rejects impossible working hours and time off', async () => {
    const { staffId } = await setupStaff([]);
    await expect(
      ctx.prisma.workingHours.create({
        data: { staffId, weekday: 1, startMinute: 600, endMinute: 540 },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.workingHours.create({
        data: { staffId, weekday: 8, startMinute: 540, endMinute: 600 },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.timeOff.create({
        data: {
          staffId,
          startsAt: new Date('2027-01-04T10:00Z'),
          endsAt: new Date('2027-01-04T09:00Z'),
        },
      }),
    ).rejects.toThrow();
  });
});

describe('schedule changes (C25)', () => {
  it.each(['weekly', 'override'])(
    'rejects concurrent replacement of the same %s hours',
    async (kind) => {
      const { staffId } = await setupStaff([
        { weekday: 1, intervals: [{ start: '08:00', end: '09:00' }] },
      ]);
      const manager = await signUp(ctx, 'manager@example.com');
      await ctx.prisma.membership.create({
        data: {
          userId: manager.userId,
          organizationId: orgId,
          role: 'manager',
          locations: { create: [{ locationId }] },
        },
      });
      const weekly = kind === 'weekly';
      const url = `${base}/staff/${staffId}/working-hours` + (weekly ? '' : '/overrides/' + MONDAY);
      const save = (user: SignedInUser, start: string) => {
        const intervals = [{ start, end: '14:00' }];
        return ctx
          .http()
          .put(url)
          .set(user.auth)
          .send(weekly ? { days: [{ weekday: 1, intervals }] } : { intervals });
      };
      if (!weekly) await save(owner, '08:00').expect(200);
      let writes!: Promise<number[]>;
      await ctx.prisma.$transaction(async (tx) => {
        // Hold the original row until both HTTP requests have reached their DELETE.
        if (weekly)
          await tx.$queryRaw`SELECT id FROM working_hours WHERE staff_id=${staffId}::uuid FOR UPDATE`;
        else
          await tx.$queryRaw`SELECT id FROM working_hours_override WHERE staff_id=${staffId}::uuid FOR UPDATE`;
        writes = Promise.all(
          [save(owner, '10:00'), save(manager, '11:00')].map(async (r) => (await r).status),
        );
        const table = weekly ? 'working_hours' : 'working_hours_override';
        for (let i = 0; i < 100; i++) {
          const [row] = await tx.$queryRaw<
            { n: number }[]
          >`SELECT count(*)::int AS n FROM pg_locks WHERE relation=${table}::regclass AND mode='RowExclusiveLock'`;
          if (row?.n === 2) return;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error('Both schedule requests must reach the locked row');
      });
      const statuses = await writes;
      expect([...statuses].sort()).toEqual([200, 409]);
      const saved = await ctx
        .http()
        .get(`${base}/staff/${staffId}/working-hours`)
        .set(owner.auth)
        .expect(200);
      expect((weekly ? saved.body.weekly : saved.body.overrides)[0].intervals).toEqual([
        { start: statuses[0] === 200 ? '10:00' : '11:00', end: '14:00' },
      ]);
    },
  );

  it('refuses another salon’s location and staff without clearing hours', async () => {
    const days = [{ weekday: 1, intervals: [{ start: '09:00', end: '10:00' }] }];
    const { staffId } = await setupStaff(days);
    const other = await signUp(ctx, 'other@example.com');
    const salon = await createOrgWithLocation(ctx, other, 'Other');
    const url = `${base}/staff/${staffId}/working-hours`;
    for (const prefix of [base, `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`]) {
      await ctx
        .http()
        .put(`${prefix}/staff/${staffId}/working-hours`)
        .set(other.auth)
        .send({ days: [] })
        .expect(404);
    }
    expect((await ctx.http().get(url).set(owner.auth).expect(200)).body.weekly).toEqual(days);
  });
});

describe('availability (C25)', () => {
  it('keeps an existing visit and its buffer when time off is added and removed', async () => {
    const { staffId, serviceId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '11:00' }] },
    ]);
    const start = new Date(zonedToInstant(MONDAY, 540, 'Europe/Warsaw')).toISOString();
    const visit = await ctx
      .http()
      .post(base + '/appointments')
      .set(owner.auth)
      .send({ staffId, serviceId, start, customer: { name: 'Jan', phone: '+48600000001' } })
      .expect(201);
    const url = `${base}/staff/${staffId}/time-off`;
    const off = await ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({ start: MONDAY + 'T09:00', end: MONDAY + 'T11:00' })
      .expect(201);
    expect((await availability(serviceId, MONDAY)).body.slots).toEqual([]);
    await ctx
      .http()
      .delete(url + '/' + off.body.id)
      .set(owner.auth)
      .expect(204);
    expect(await ctx.prisma.appointment.findUnique({ where: { id: visit.body.id } })).toMatchObject(
      { status: 'confirmed', startAt: new Date(start) },
    );
    expect((await availability(serviceId, MONDAY)).body.slots).toMatchObject([{ time: '10:00' }]);
  });

  it('adds time off once when the request is repeated with the same key', async () => {
    const { staffId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '09:00', end: '11:00' }] },
    ]);
    const add = (key?: string, end = 'T11:00') => {
      const request = ctx.http().post(`${base}/staff/${staffId}/time-off`).set(owner.auth);
      return (key ? request.set('Idempotency-Key', key) : request).send({
        start: MONDAY + 'T09:00',
        end: MONDAY + end,
      });
    };
    const count = () => ctx.prisma.timeOff.count({ where: { staffId } });
    const first = await add('time-off-retry').expect(201);
    expect((await add('time-off-retry').expect(201)).body).toEqual(first.body);
    expect(await count()).toBe(1);
    const other = await add('time-off-retry', 'T10:00').expect(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    // Older apps send no key: every request stands for itself.
    await add().expect(201);
    expect(await count()).toBe(2);
  });

  it('counts cleanup when choosing the shortest service for today in New York', async () => {
    const { staffId, serviceId } = await setupStaff([
      { weekday: 1, intervals: [{ start: '21:00', end: '21:50' }] },
    ]);
    const second = await ctx
      .http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ ...haircut, name: 'Trim', durationMinutes: 50, bufferMinutes: 0 })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/services`)
      .set(owner.auth)
      .send({ serviceIds: [serviceId, second.body.id] })
      .expect(200);
    const location = await ctx.prisma.location.update({
      where: { id: locationId },
      data: { timezone: 'America/New_York' },
    });
    const api = ctx.app.get(AvailabilityService);
    const now = Date.parse('2027-01-05T01:00Z');
    expect(
      (
        await api.forPublic(
          location,
          { serviceId: second.body.id, from: MONDAY, to: MONDAY },
          { now },
        )
      ).slots,
    ).toHaveLength(1);
    expect(await api.freeToday(location, now)).toEqual({ date: MONDAY, staffIds: [staffId] });
    expect((await api.freeToday(location, now + 60000)).staffIds).toEqual([]);
  });

  it('offers repeated local times once across specialists without combining different instants', async () => {
    const date = '2027-10-31';
    const days = [{ weekday: 7, intervals: [{ start: '02:00', end: '03:00' }] }];
    const { serviceId, staffId } = await setupStaff(days);
    const second = await ctx
      .http()
      .post(base + '/staff')
      .set(owner.auth)
      .send({ displayName: 'Ola', serviceIds: [serviceId] })
      .expect(201);
    const id = second.body.id;
    await ctx
      .http()
      .put(`${base}/staff/${id}/working-hours`)
      .set(owner.auth)
      .send({ days })
      .expect(200);
    await ctx.prisma.timeOff.create({
      data: {
        staffId: id,
        startsAt: new Date(date + 'T00:00Z'),
        endsAt: new Date(date + 'T01:00Z'),
      },
    });
    const slots = (await availability(serviceId, date)).body.slots;
    expect(slots.filter((s: { time: string }) => s.time === '02:00')).toMatchObject([
      { start: date + 'T00:00:00.000Z', staffIds: [staffId] },
    ]);
    expect((await availability(serviceId, date, date, id)).body.slots[0].start).toBe(
      date + 'T01:00:00.000Z',
    );
  });
});

describe('schedule changes (E017)', () => {
  const shift = (start: string) => [{ start, end: '18:00' }];
  const week = (start: string) => [{ weekday: 1, intervals: shift(start) }];
  const period = { start: MONDAY + 'T09:00', end: MONDAY + 'T14:00' };

  async function managerAt(branchId: string, email = 'manager@example.com') {
    const manager = await signUp(ctx, email);
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: manager.userId,
        role: 'manager',
        locations: { create: [{ locationId: branchId }] },
      },
    });
    return manager;
  }

  function editor(staffId: string, kind: string) {
    const hours = base + '/staff/' + staffId + '/working-hours';
    const weekly = kind === 'weekly';
    const url = weekly ? hours : hours + '/overrides/' + MONDAY;
    const read = async (user: SignedInUser) => {
      const { body } = await ctx.http().get(hours).set(user.auth).expect(200);
      return weekly
        ? body.weekly
        : (body.overrides.find((day: { date: string }) => day.date === MONDAY)?.intervals ?? []);
    };
    const save = (user: SignedInUser, start: string, expectedHours?: unknown) =>
      ctx
        .http()
        .put(url)
        .set(user.auth)
        .send(
          weekly
            ? { days: week(start), expectedHours }
            : { intervals: shift(start), expectedHours },
        );
    return { read, save, template: weekly ? week : shift };
  }

  it.each(['weekly', 'override'])(
    'keeps the first edit when a stale %s form is saved later',
    async (kind) => {
      const { staffId } = await setupStaff([]);
      const first = await managerAt(locationId);
      const second = await managerAt(locationId, 'second@example.com');
      const { read, save, template } = editor(staffId, kind);
      await save(owner, '08:00').expect(200);
      const original = await read(first);
      const stale = await read(second);
      await save(first, '09:00', original).expect(200);
      const conflict = await save(second, '10:00', stale).expect(409);
      expectError(conflict.body, 'VERSION_CONFLICT');
      expect(await read(second)).toEqual(template('09:00'));
      await save(second, '11:00').expect(200);
      expect(await read(owner)).toEqual(template('11:00'));
    },
  );

  it.each(['weekly', 'override'])(
    'accepts just one parallel edit of empty %s hours',
    async (kind) => {
      const { staffId } = await setupStaff([]);
      const manager = await managerAt(locationId);
      const { read, save, template } = editor(staffId, kind);
      const results = await Promise.all([save(owner, '09:00', []), save(manager, '10:00', [])]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
      expect(await read(owner)).toEqual(template(results[0].status === 200 ? '09:00' : '10:00'));
    },
  );

  it('compares only the edited date and normalizes order, breaks and days off', async () => {
    const monday = [{ start: '08:00', end: '10:00' }, ...shift('12:00')];
    const { staffId } = await setupStaff([{ weekday: 1, intervals: monday }]);
    const hours = base + '/staff/' + staffId + '/working-hours';
    const url = hours + '/overrides/' + MONDAY;
    await ctx
      .http()
      .put(url)
      .set(owner.auth)
      .send({ intervals: monday, expectedHours: [] })
      .expect(200);
    await ctx
      .http()
      .put(hours)
      .set(owner.auth)
      .send({
        days: week('09:00'),
        expectedHours: [
          { weekday: 3, intervals: [] },
          { weekday: 1, intervals: [...monday].reverse() },
        ],
      })
      .expect(200);
    await ctx
      .http()
      .put(url)
      .set(owner.auth)
      .send({ intervals: shift('09:00'), expectedHours: [...monday].reverse() })
      .expect(200);
    await ctx.http().delete(url).set(owner.auth).expect(204);
    await ctx
      .http()
      .put(url)
      .set(owner.auth)
      .send({ intervals: monday, expectedHours: shift('09:00') })
      .expect(409);
  });

  it('warns about five overlapping visits before saving and never returns client details', async () => {
    const { staffId, serviceId } = await setupStaff(week('08:00'));
    const url = base + '/staff/' + staffId + '/time-off';
    const book = async (hour: number) => {
      const start = new Date(zonedToInstant(MONDAY, hour * 60, 'Europe/Warsaw')).toISOString();
      const { body } = await ctx
        .http()
        .post(base + '/appointments')
        .set(owner.auth)
        .send({ staffId, serviceId, start, customer: { name: 'Jan', phone: '+48600000001' } })
        .expect(201);
      return body.id as string;
    };
    for (const hour of [14, 8, 13, 12, 11, 10, 9]) await book(hour);
    const cancelled = await book(15);
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled' },
    });
    const before = await ctx.prisma.appointment.findMany({ orderBy: { startAt: 'asc' } });
    const warning = await ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({ ...period, checkAppointments: true })
      .expect(409);
    expectError(warning.body, 'APPOINTMENTS_IN_THE_WAY');
    expect(warning.body.affectedCount).toBe(5);
    expect(warning.body.affectedVisits).toEqual(
      before.slice(1, 6).map(({ startAt, endAt }) => ({
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      })),
    );
    const cleanup = await ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({
        start: MONDAY + 'T09:50',
        end: MONDAY + 'T10:00',
        checkAppointments: true,
      })
      .expect(409);
    expect(cleanup.body.affectedVisits).toEqual(warning.body.affectedVisits.slice(0, 1));
    expect(await ctx.prisma.timeOff.count()).toBe(0);
    await ctx.http().post(url).set(owner.auth).send(period).expect(201);
    await ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({
        start: MONDAY + 'T15:00',
        end: MONDAY + 'T16:00',
        checkAppointments: true,
      })
      .expect(201);
    expect(await ctx.prisma.appointment.findMany({ orderBy: { startAt: 'asc' } })).toEqual(before);
  });

  it.each([
    ['2027-10-30T09:00', '2028-10-30T09:00', 201],
    ['2027-03-27T09:00', '2028-03-27T09:01', 400],
  ] as const)('limits time off to 366 local days from %s', async (start, end, status) => {
    const { staffId } = await setupStaff([]);
    const res = await ctx
      .http()
      .post(base + '/staff/' + staffId + '/time-off')
      .set(owner.auth)
      .send({ start, end })
      .expect(status);
    if (status === 201) expect(res.body).toMatchObject({ start, end });
    else expectError(res.body, 'VALIDATION_ERROR');
  });

  it('rejects foreign staff and managers of a different branch before checking or writing', async () => {
    const { staffId } = await setupStaff(week('08:00'));
    const other = await signUp(ctx, 'other@example.com');
    const salon = await createOrgWithLocation(ctx, other, 'Other');
    const branch = await ctx
      .http()
      .post('/v1/organizations/' + orgId + '/locations')
      .set(owner.auth)
      .send({ name: 'Wola', addressLine: 'ul. Wolska 1', city: 'Warszawa', postalCode: '01-001' })
      .expect(201);
    const manager = await managerAt(branch.body.id);
    for (const [user, prefix] of [
      [other, '/v1/organizations/' + salon.orgId + '/locations/' + salon.locationId],
      [manager, base],
    ] as const) {
      const staff = prefix + '/staff/' + staffId;
      await ctx
        .http()
        .put(staff + '/working-hours')
        .set(user.auth)
        .send({ days: [], expectedHours: [] })
        .expect(404);
      await ctx
        .http()
        .put(staff + '/working-hours/overrides/' + MONDAY)
        .set(user.auth)
        .send({ intervals: shift('09:00'), expectedHours: [] })
        .expect(404);
      await ctx
        .http()
        .post(staff + '/time-off')
        .set(user.auth)
        .send({ ...period, checkAppointments: true })
        .expect(404);
    }
    const saved = await ctx
      .http()
      .get(base + '/staff/' + staffId + '/working-hours')
      .set(owner.auth)
      .expect(200);
    expect(saved.body).toMatchObject({ weekly: week('08:00'), overrides: [] });
    expect(await ctx.prisma.timeOff.count()).toBe(0);
  });

  it('managing the team alone does not grant access to another specialist’s visits', async () => {
    const { staffId } = await setupStaff([]);
    const pro = await signUp(ctx, 'pro@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: pro.userId,
        role: 'staff',
        staffAccess: 'specialist_pro',
        permissionOverrides: { manageTeam: true, viewAllAppointments: false },
        locations: { create: { locationId } },
      },
    });
    const url = base + '/staff/' + staffId + '/time-off';
    const res = await ctx
      .http()
      .post(url)
      .set(pro.auth)
      .send({ ...period, checkAppointments: true })
      .expect(403);
    expect(res.body.affectedVisits).toBeUndefined();
    expect(await ctx.prisma.timeOff.count()).toBe(0);
    await ctx.http().post(url).set(pro.auth).send(period).expect(201);
  });
});

describe('N29 working hours and future visits', () => {
  const zone = 'Europe/Warsaw';
  const date = addDays(localToday(Date.now(), zone), 7);
  const weekday = isoWeekday(date);
  const hours = (start = '08:00', end = '18:00') => [{ start, end }];
  const week = (intervals = hours()) => [{ weekday, intervals }];

  async function fixture() {
    const { staffId, serviceId } = await setupStaff(week());
    const url = base + '/staff/' + staffId + '/working-hours';
    const special = url + '/overrides/' + date;
    async function book(hour: number, day = date) {
      const start = new Date(zonedToInstant(day, hour * 60, zone)).toISOString();
      const { body } = await ctx
        .http()
        .post(base + '/appointments')
        .set(owner.auth)
        .send({ staffId, serviceId, start, customer: { name: 'Mila', phone: '+48600000011' } })
        .expect(201);
      return body.id as string;
    }
    const save = (user: SignedInUser, days: ReturnType<typeof week>, confirmHours?: string) =>
      ctx.http().put(url).set(user.auth).send({ days, confirmHours });
    const read = async () => (await ctx.http().get(url).set(owner.auth).expect(200)).body;
    return { staffId, url, special, book, save, read };
  }

  it('lists only newly excluded visits in order, ignores special dates and checks breaks and cleanup', async () => {
    const { url, book, save, read } = await fixture();
    const next = addDays(date, 7);
    await ctx
      .http()
      .put(url + '/overrides/' + next)
      .set(owner.auth)
      .send({ intervals: hours() })
      .expect(200);
    await book(8, next);
    const late = await book(17);
    const early = await book(8);
    await book(10);
    const cancelled = await book(12);
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled' },
    });
    const before = await ctx.prisma.appointment.findMany({ orderBy: { startAt: 'asc' } });
    const days = week([
      ...hours('09:00', '10:30'),
      ...hours('10:30', '12:00'),
      ...hours('13:00', '17:45'),
    ]);
    const warning = await save(owner, days).expect(409);
    expectError(warning.body, 'APPOINTMENTS_IN_THE_WAY');
    expect(warning.body.affectedCount).toBe(2);
    expect(warning.body.affectedVisits).toEqual(
      before
        .filter((v) => [early, late].includes(v.id))
        .map(({ id, startAt, endAt }) => ({
          id,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
        })),
    );
    expect((await read()).weekly).toEqual(week());
    await save(owner, days, warning.body.confirmHours).expect(200);
    await save(owner, days).expect(200);
    expect((await read()).weekly).toEqual(days);
    expect(await ctx.prisma.appointment.findMany({ orderBy: { startAt: 'asc' } })).toEqual(before);
  });

  it('requires fresh agreement when a new visit or a different edit changes the review', async () => {
    const { book, save, read } = await fixture();
    await book(9);
    const first = await save(owner, []).expect(409);
    const confirm = first.body.confirmHours;
    expect(confirm).toMatch(/^[a-f0-9]{64}$/);
    await save(owner, week(hours('11:00')), confirm).expect(409);
    await book(11);
    const updated = await save(owner, [], confirm).expect(409);
    expect(updated.body.affectedCount).toBe(2);
    expect((await read()).weekly).toEqual(week());
    await save(owner, [], updated.body.confirmHours).expect(200);
    expect((await read()).weekly).toEqual([]);
  });

  it('includes a visit committed while the hours edit is waiting for the booking lock', async () => {
    const { book, staffId, save, read } = await fixture();
    const id = await book(9);
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'cancelled' } });
    let result!: Promise<number>;
    await ctx.prisma.$transaction(async (tx) => {
      await lockStaff(tx, staffId);
      await tx.appointment.update({ where: { id }, data: { status: 'confirmed' } });
      result = save(owner, []).then((res) => res.status);
      for (let i = 0; i < 100; i++) {
        const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT FROM pg_locks WHERE locktype='advisory'
            AND NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`;
        if (row?.waiting) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('The schedule must wait for the booking');
    });
    expect(await result).toBe(409);
    expect((await read()).weekly).toEqual(week());
  });

  it('ignores a past visit and a previously accepted exception when changing another day', async () => {
    const { book, save } = await fixture();
    const past = await book(11);
    const start = zonedToInstant(addDays(date, -14), 11 * 60, zone);
    await ctx.prisma.appointment.update({
      where: { id: past },
      data: {
        startAt: new Date(start),
        endAt: new Date(start + 45 * 60000),
        blockedUntil: new Date(start + 60 * 60000),
      },
    });
    await save(owner, []).expect(200);
    await save(owner, week()).expect(200);
    await book(8);
    const warning = await save(owner, week(hours('09:00'))).expect(409);
    await save(owner, week(hours('09:00')), warning.body.confirmHours).expect(200);
    await save(owner, [
      ...week(hours('09:00')),
      { weekday: (weekday % 7) + 1, intervals: hours() },
    ]).expect(200);
  });

  it('checks a manager’s new special day, its replacement and the return to weekly hours', async () => {
    const { special, book, read } = await fixture();
    const manager = await signUp(ctx, 'hours-manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: manager.userId,
        role: 'manager',
        locations: { create: { locationId } },
      },
    });
    const put = (intervals: ReturnType<typeof hours>, confirmHours?: string) =>
      ctx.http().put(special).set(manager.auth).send({ intervals, confirmHours });
    const morning = await book(8);
    await book(8, addDays(date, 7));
    const first = await put(hours('10:00')).expect(409);
    expect(first.body.affectedVisits).toMatchObject([{ id: morning }]);
    expect((await read()).overrides).toEqual([]);
    await put(hours('10:00'), first.body.confirmHours).expect(200);
    await put(hours('07:00')).expect(200);
    const extra = await book(7);
    await put(hours('08:00')).expect(409);
    const warning = await ctx.http().delete(special).set(manager.auth).expect(409);
    expect(warning.body.affectedVisits).toMatchObject([{ id: extra }]);
    expect((await read()).overrides).toEqual([{ date, intervals: hours('07:00') }]);
    await ctx
      .http()
      .delete(special)
      .set(manager.auth)
      .query({ confirmHours: warning.body.confirmHours })
      .expect(204);
    expect((await read()).overrides).toEqual([]);
    expect(await ctx.prisma.appointment.count()).toBe(3);
  });

  it('checks team access separately from visit visibility and rechecks membership on confirmation', async () => {
    const { book, save, read, staffId } = await fixture();
    const id = await book(9);
    const user = await signUp(ctx, 'hours-pro@example.com');
    const member = await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: user.userId,
        role: 'staff',
        staffAccess: 'reception',
        locations: { create: { locationId } },
      },
    });
    const where = { id: member.id };
    await save(user, []).expect(403);
    await ctx.prisma.membership.update({ where, data: { staffAccess: 'specialist_pro' } });
    await save(user, []).expect(403);
    await ctx.prisma.membership.update({
      where,
      data: { permissionOverrides: { manageTeam: true, viewAllAppointments: false } },
    });
    const hidden = await save(user, []).expect(409);
    expect(hidden.body.affectedVisits).toBeUndefined();
    expect(hidden.body.affectedCount).toBeUndefined();
    expect(JSON.stringify(hidden.body)).not.toContain(id);
    await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: user.userId } });
    const own = await save(user, []).expect(409);
    expect(own.body.affectedVisits).toMatchObject([{ id }]);
    await ctx.prisma.membership.delete({ where });
    await save(user, [], own.body.confirmHours).expect(404);
    expect((await read()).weekly).toEqual(week());
  });
});
