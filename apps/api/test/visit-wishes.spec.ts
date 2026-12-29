import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 80: the client's wishes for a visit — asked on the last booking step. */

const TZ = 'Europe/Warsaw';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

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
  ({ orgId, slug } = org);
  base = `/v1/organizations/${orgId}/locations/${org.locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  await settings({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
  day = addDays(localToday(Date.now(), TZ), 3);
});

async function settings(changes: object) {
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  return ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, ...changes });
}

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(): string {
  const match = ctx.mail.lastTo(CLIENT.email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

/** Books online with these wishes; returns the confirmation body. */
async function book(hh: number, wishes?: object) {
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh) })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({ holdToken: h.body.holdToken, ...CLIENT })
    .expect(202);
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code: lastCode(), ...(wishes ? { wishes } : {}) })
    .expect(200);
  return c.body as {
    appointment: { id: string; wishes: object; wishQuestions: object; canChangeWishes: boolean };
    manageToken: string;
  };
}

describe('visit wishes', () => {
  it('the salon chooses the questions: mood and note by default, drinks it offers', async () => {
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(loc.body).toMatchObject({ askMood: true, askDrink: false, drinks: [], askNote: true });
    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(page.body.wishQuestions).toEqual({ mood: true, drinks: [], note: true });

    const saved = await settings({
      askDrink: true,
      drinks: ['tea', 'coffee', 'tea'],
      askMood: false,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ askMood: false, askDrink: true, drinks: ['tea', 'coffee'] });
    const after = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(after.body.wishQuestions).toEqual({
      mood: false,
      drinks: ['tea', 'coffee'],
      drinkMenu: ['Herbata', 'Kawa'].map((name) => ({
        id: expect.any(String),
        name,
        photoUrl: null,
      })),
      note: true,
    });

    // "none" is an answer, not something a salon offers.
    expect((await settings({ drinks: ['none'] })).status).toBe(400);
  });

  it('answers are kept on the visit and the client; questions not asked are ignored', async () => {
    await settings({ askDrink: true, drinks: ['coffee', 'water'] });
    const first = await book(10, {
      mood: 'quiet',
      drink: 'tea', // not offered: dropped
      note: '  Wrażliwa skóra głowy  ',
    });
    expect(first.appointment.wishes).toEqual({
      mood: 'quiet',
      drink: null,
      note: 'Wrażliwa skóra głowy',
    });
    expect(first.appointment.wishQuestions).toEqual({
      mood: true,
      drinks: ['coffee', 'water'],
      drinkMenu: ['Kawa', 'Woda'].map((name) => ({ id: expect.any(String), name, photoUrl: null })),
      note: true,
    });

    // The salon sees them on the visit (like the visit note).
    const visit = await ctx
      .http()
      .get(`${base}/appointments/${first.appointment.id}`)
      .set(owner.auth)
      .expect(200);
    expect(visit.body.wishes).toEqual({ mood: 'quiet', drink: null, note: 'Wrażliwa skóra głowy' });

    // Remembered on the client's card for the next booking.
    const customer = await ctx.prisma.customer.findFirstOrThrow({
      where: { email: CLIENT.email },
    });
    expect([customer.wishMood, customer.wishDrink, customer.wishNote]).toEqual([
      'quiet',
      null,
      'Wrażliwa skóra głowy',
    ]);

    // A skipped step does not wipe what was remembered; the visit itself has no wishes.
    const second = await book(12);
    expect(second.appointment.wishes).toEqual({ mood: null, drink: null, note: null });
    const still = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(still.wishMood).toBe('quiet');

    // Too long a note is refused.
    const h = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: at(14) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.body.holdId}/code`)
      .send({ holdToken: h.body.holdToken, ...CLIENT })
      .expect(202);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.body.holdId}/confirm`)
      .send({ holdToken: h.body.holdToken, code: lastCode(), wishes: { note: 'x'.repeat(201) } })
      .expect(400);
  });

  it('the client changes them by the link until the visit starts', async () => {
    await settings({ askDrink: true, drinks: ['coffee'] });
    const booked = await book(10, { mood: 'chat' });
    const url = `/v1/public/appointments/${booked.manageToken}`;
    expect(booked.appointment.canChangeWishes).toBe(true);

    const changed = await ctx
      .http()
      .put(`${url}/wishes`)
      .send({ mood: 'relax', drink: 'coffee', note: 'Bez golenia karku' })
      .expect(200);
    expect(changed.body.wishes).toEqual({
      mood: 'relax',
      drink: 'coffee',
      drinkId: expect.any(String),
      drinkName: 'Kawa',
      drinkPhotoUrl: null,
      note: 'Bez golenia karku',
    });
    const read = await ctx.http().get(url).expect(200);
    expect(read.body.wishes.mood).toBe('relax');
    const customer = await ctx.prisma.customer.findFirstOrThrow({
      where: { email: CLIENT.email },
    });
    expect(customer.wishDrink).toBe('coffee');
    const history = await ctx
      .http()
      .get(`${base}/appointments/${booked.appointment.id}`)
      .set(owner.auth)
      .expect(200);
    expect(history.body.history.map((e: { type: string }) => e.type)).toContain('wishes_changed');

    // Clearing the note; "none" is always a valid drink answer.
    const cleared = await ctx
      .http()
      .put(`${url}/wishes`)
      .send({ note: '', drink: 'none' })
      .expect(200);
    expect(cleared.body.wishes).toEqual({ mood: 'relax', drink: 'none', note: null });

    // Once the visit has started — too late.
    const start = new Date(Date.now() - 60_000);
    await ctx.prisma.appointment.update({
      where: { id: booked.appointment.id },
      data: {
        startAt: start,
        endAt: new Date(start.getTime() + 30 * 60_000),
        blockedUntil: new Date(start.getTime() + 30 * 60_000),
      },
    });
    const late = await ctx.http().put(`${url}/wishes`).send({ mood: 'quiet' }).expect(409);
    expect(late.body.error.code).toBe('TOO_LATE_TO_CHANGE');
    expect((await ctx.http().get(url).expect(200)).body.canChangeWishes).toBe(false);
    await ctx.http().put(`/v1/public/appointments/not-a-token/wishes`).send({}).expect(404);
  });
});

describe('location drink menu', () => {
  it('keeps drink choices, photos and the name booked by the client isolated', async () => {
    const saved = await settings({ askDrink: true, drinkMenu: [{ name: 'Cola' }] });
    expect(saved.status).toBe(200);
    const drink = saved.body.drinkMenu[0];
    const path = base + '/photos/drinks/' + drink.id;
    const jpeg = await sharp({
      create: { width: 480, height: 240, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer();
    const upload = (url: string, bytes: Buffer, auth = owner.auth) =>
      ctx.http().put(url).set(auth).set('Content-Type', 'image/jpeg').send(bytes);
    const member = await signUp(ctx, 'specialist@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: member.userId,
        role: 'staff',
        locations: { create: { locationId: saved.body.id } },
      },
    });
    await upload(path, jpeg, member.auth).expect(403);
    await ctx
      .http()
      .patch(base)
      .set(member.auth)
      .send({ version: saved.body.version, drinkMenu: [] })
      .expect(403);
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const otherBase = '/v1/organizations/' + other.orgId + '/locations/' + other.locationId;
    await upload(otherBase + '/photos/drinks/' + drink.id, jpeg).expect(404);
    await ctx
      .http()
      .patch(otherBase)
      .set(owner.auth)
      .send({ version: 1, drinkMenu: [drink] })
      .expect(400);
    await upload(path, Buffer.alloc(2 * 1024 * 1024 + 1)).expect(413);
    await upload(path, Buffer.from([255, 216, 255])).expect(415);
    const photo = (await upload(path, jpeg).expect(200)).body;
    const picture = await ctx.http().get(photo.url).expect(200);
    expect(await sharp(picture.body).metadata()).toMatchObject({
      width: 256,
      height: 256,
      format: 'webp',
    });
    expect(
      (
        await ctx
          .http()
          .get(base + '/photos')
          .set(owner.auth)
      ).body,
    ).toEqual([]);
    const visit = await book(10, { drinkId: drink.id });
    expect(visit.appointment.wishes).toMatchObject({ drinkId: drink.id, drinkPhotoUrl: photo.url });
    const card = async () =>
      (
        await ctx
          .http()
          .get(base + '/appointments/' + visit.appointment.id)
          .set(owner.auth)
          .expect(200)
      ).body.wishes;
    expect(await card()).toMatchObject({
      drinkId: drink.id,
      drink: null,
      drinkName: 'Cola',
      drinkPhotoUrl: photo.url,
    });
    await settings({ drinkMenu: [{ id: drink.id, name: 'Cola Zero' }] });
    expect((await card()).drinkName).toBe('Cola');
    const url = '/v1/public/appointments/' + visit.manageToken + '/wishes';
    await ctx.http().put(url).send({ drink: 'none' }).expect(200);
    const edited = await ctx.http().put(url).send({ drinkId: drink.id }).expect(200);
    expect(edited.body.wishes.drinkName).toBe('Cola Zero');
    await settings({ drinkMenu: [] });
    expect(await card()).toMatchObject({
      drinkName: 'Cola Zero',
      drinkId: null,
      drinkPhotoUrl: null,
    });
    await ctx.http().get(photo.url).expect(404);
  });

  it('limits names and menu size and keeps custom drinks when an old app changes settings', async () => {
    expect((await settings({ drinkMenu: [{ name: 'x'.repeat(31) }] })).status).toBe(400);
    const full = Array.from({ length: 12 }, (_, i) => ({ name: 'Cola ' + i }));
    expect((await settings({ drinkMenu: [...full, { name: 'one more' }] })).status).toBe(400);
    expect((await settings({ drinkMenu: full })).status).toBe(200);
    expect((await settings({ drinks: ['tea'] })).status).toBe(400);
    const saved = await settings({ drinkMenu: [{ name: 'Cola' }, { name: 'Kawa' }] });
    expect(saved.body.drinks).toEqual(['coffee']);
    const legacy = await settings({ drinks: ['tea'] });
    expect(legacy.body.drinkMenu.map((d: { name: string }) => d.name)).toEqual(['Herbata', 'Cola']);
    const [tea, cola] = legacy.body.drinkMenu;
    const reordered = await settings({ drinkMenu: [cola, tea] });
    expect(reordered.body.drinkMenu.map((d: { id: string }) => d.id)).toEqual([cola.id, tea.id]);
  });

  it('migrates only the legacy drinks offered by each salon, preserving their order', async () => {
    const sql = readFileSync(
      resolve(__dirname, '../prisma/migrations/20261205040000_location_drinks/migration.sql'),
      'utf8',
    );
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE SCHEMA drink_migration_test');
      await tx.$executeRawUnsafe('SET LOCAL search_path TO drink_migration_test, public');
      for (const ddl of [
        'CREATE TABLE location (id uuid PRIMARY KEY, drinks visit_drink[])',
        'CREATE TABLE photo (id uuid PRIMARY KEY)',
        'CREATE TABLE appointment (location_id uuid, wish_drink visit_drink)',
        'CREATE TABLE customer (wish_drink visit_drink)',
        "INSERT INTO location VALUES (gen_random_uuid(), ARRAY['water','coffee','tea']::visit_drink[]), (gen_random_uuid(), ARRAY[]::visit_drink[])",
        "INSERT INTO appointment SELECT id, 'tea' FROM location WHERE cardinality(drinks)>0",
        ...sql
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean),
      ])
        await tx.$executeRawUnsafe(ddl);
      expect(await tx.$queryRawUnsafe('SELECT name FROM location_drink ORDER BY position')).toEqual(
        [{ name: 'Woda' }, { name: 'Kawa' }, { name: 'Herbata' }],
      );
      expect(
        await tx.$queryRawUnsafe(
          'SELECT wish_drink_name FROM appointment JOIN location_drink ON location_drink.id=wish_drink_id',
        ),
      ).toEqual([{ wish_drink_name: 'Herbata' }]);
      await tx.$executeRawUnsafe('DROP SCHEMA drink_migration_test CASCADE');
    });
  });
});

it('matches old app drink choices to the current names after a rename, swap or duplicate removal', async () => {
  const saved = await settings({ askDrink: true, drinks: ['coffee', 'tea'] });
  const [coffee, tea] = saved.body.drinkMenu;
  const swapped = await settings({
    drinkMenu: [{ id: coffee.id, name: 'Herbata' }, { id: tea.id, name: 'Kawa' }, { name: 'Kawa' }],
  });
  expect(swapped.status).toBe(200);
  expect.soft(swapped.body.drinks).toEqual(['tea', 'coffee']);
  const booked = await book(10, { drink: 'coffee' });
  expect
    .soft(booked.appointment.wishes)
    .toMatchObject({ drink: 'coffee', drinkName: 'Kawa', drinkId: tea.id });
  const duplicate = swapped.body.drinkMenu[2];
  const changed = await settings({ drinkMenu: [{ id: coffee.id, name: 'Cola' }, duplicate] });
  // Cola was "Herbata" until now: a rename keeps the choice of the old app.
  expect(changed.body.drinks).toEqual(['tea', 'coffee']);
  const next = await book(11, { drink: 'coffee' });
  expect(next.appointment.wishes).toMatchObject({ drinkName: 'Kawa', drinkId: duplicate.id });
});

it('keeps the old app drink choice when a standard drink gets the salon its own name', async () => {
  const saved = await settings({ askDrink: true, drinks: ['coffee', 'tea'] });
  const [coffee, tea] = saved.body.drinkMenu;
  // A second "Kawa" does not take the choice away from the renamed one.
  const renamed = await settings({
    drinkMenu: [{ id: coffee.id, name: 'Espresso' }, tea, { name: 'Kawa' }].map((d) => ({
      id: 'id' in d ? d.id : undefined,
      name: d.name,
    })),
  });
  expect(renamed.status).toBe(200);
  expect(renamed.body.drinks).toEqual(['coffee', 'tea']);
  const booked = await book(10, { drink: 'coffee' });
  expect(booked.appointment.wishes).toMatchObject({ drinkName: 'Espresso', drinkId: coffee.id });
  // Taking the name of another standard drink is no longer that choice.
  const taken = await settings({ drinkMenu: [{ id: coffee.id, name: 'Herbata' }] });
  expect(taken.body.drinks).toEqual(['tea']);
});

describe('E073: wishes on the visit and in the calendar', () => {
  const calendar = (user: SignedInUser) =>
    ctx.http().get(`${base}/calendar`).query({ from: day, to: day }).set(user.auth).expect(200);

  it('keeps the selected drink private from another specialist and another salon', async () => {
    const saved = await settings({ askDrink: true, drinkMenu: [{ name: 'Latte' }] });
    const drinkId: string = saved.body.drinkMenu[0].id;
    const { appointment } = await book(10, {
      drinkId: drinkId.toUpperCase(),
      mood: 'quiet',
      note: 'Bez perfum 🙂',
    });
    const path = `/appointments/${appointment.id}`;
    const card = (
      await ctx
        .http()
        .get(base + path)
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(card.wishes).toMatchObject({
      drinkId,
      drinkName: 'Latte',
      mood: 'quiet',
      note: 'Bez perfum 🙂',
    });
    expect((await calendar(owner)).body.appointments[0].wishes).toEqual(card.wishes);

    const colleague = await signUp(ctx, 'colleague@example.com');
    const locationId: string = saved.body.id;
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: colleague.userId,
        role: 'staff',
        locations: { create: { locationId } },
        permissionOverrides: { viewAllAppointments: false },
      },
    });
    await ctx.prisma.staffMember.create({
      data: { locationId, userId: colleague.userId, displayName: 'Ola' },
    });
    for (const suffix of ['', '/photos']) {
      await ctx
        .http()
        .get(base + path + suffix)
        .set(colleague.auth)
        .expect(404);
    }
    expect((await calendar(colleague)).body.appointments).toEqual([]);

    const other = await signUp(ctx, 'other@example.com');
    const salon = await createOrgWithLocation(ctx, other, 'Other');
    const foreign = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}${path}`;
    for (const suffix of ['', '/photos']) {
      await ctx
        .http()
        .get(foreign + suffix)
        .set(other.auth)
        .expect(404);
    }
    await ctx
      .http()
      .post(foreign + '/cancel')
      .set(other.auth)
      .send({ version: card.version, reason: 'Wrong salon' })
      .expect(404);
    const unchanged = (
      await ctx
        .http()
        .get(base + path)
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(unchanged).toMatchObject({
      status: 'confirmed',
      version: card.version,
      wishes: card.wishes,
    });
  });

  it('clears the entire wish including the menu snapshot when the client is erased', async () => {
    await settings({ askDrink: true, drinks: ['coffee'] });
    const { appointment, manageToken } = await book(10, {
      mood: 'quiet',
      drink: 'coffee',
      note: 'Bez perfum',
    });
    expect(appointment.wishes).toMatchObject({ drinkId: expect.any(String), drinkName: 'Kawa' });
    await ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}).expect(200);
    const customer = await ctx.prisma.customer.findFirstOrThrow({ where: { email: CLIENT.email } });
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);

    const empty = { drink: null, mood: null, note: null };
    const card = await ctx
      .http()
      .get(`${base}/appointments/${appointment.id}`)
      .set(owner.auth)
      .expect(200);
    expect(card.body.wishes).toEqual(empty);
    const [visit] = (await calendar(owner)).body.appointments;
    expect(visit.id).toBe(appointment.id);
    expect(visit.wishes).toEqual(empty);
  });
});
