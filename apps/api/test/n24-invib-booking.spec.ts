import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetState, signUp, type TestContext } from './helpers';
import { makeSalon, north, type MadeSalon } from './search-fixture';

type Auth = Record<string, string>;
const CUT = 'Strzyżenie';
const ANNA = 'anna.client@example.com';
const DONE = new Date('2027-01-02T07:00:00Z');
const ENDED = new Date('2027-01-02T07:30:00Z');

let ctx: TestContext;
let salon: MadeSalon;
let owner: Auth;
let manager: Auth;
let nazar: Auth;
let ilian: Auth;
let anna: Auth;
let jpeg: Buffer;
beforeAll(async () => {
  ctx = await createTestApp();
  jpeg = await sharp({
    create: { width: 1200, height: 1500, channels: 3, background: '#886644' },
  })
    .jpeg()
    .toBuffer();
});
afterAll(async () => {
  await ctx.app.close();
});

async function member(of: MadeSalon, email: string, role: 'owner' | 'manager' | 'staff') {
  const user = await signUp(ctx, email);
  await ctx.prisma.membership.create({
    data: {
      organizationId: of.orgId,
      userId: user.userId,
      role,
      ...(role === 'owner' ? {} : { locations: { create: { locationId: of.locationId } } }),
    },
  });
  return user;
}
async function signIn(email: string): Promise<Auth> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}
/** A paid and finished visit of the client with this e-mail. */
async function visit(
  of = salon,
  staff = 'Nazar',
  email: string | null = ANNA,
  status = 'completed',
) {
  const card =
    (email &&
      (await ctx.prisma.customer.findFirst({ where: { organizationId: of.orgId, email } }))) ||
    (await ctx.prisma.customer.create({
      data: { organizationId: of.orgId, name: 'Anna', phone: '+48500100200', email },
    }));
  const row = await ctx.prisma.appointment.create({
    data: {
      locationId: of.locationId,
      staffId: of.staff[staff]!,
      serviceId: of.services[CUT]!,
      customerId: card.id,
      status: status as 'completed',
      source: 'manual',
      startAt: DONE,
      endAt: ENDED,
      blockedUntil: ENDED,
      durationMinutes: 30,
      bufferMinutes: 0,
      priceGrosze: 14000,
    },
  });
  return row.id;
}
const base = (of = salon) => `/v1/organizations/${of.orgId}/locations/${of.locationId}`;
const at = (id: string, of = salon) => `${base(of)}/appointments/${id}/invib`;
const put = (path: string, auth: Auth) =>
  ctx.http().put(path).set(auth).set('Content-Type', 'image/jpeg').send(jpeg);
const ask = (id: string, auth = nazar, style = 'taper_fade', of = salon) =>
  ctx
    .http()
    .post(`${at(id, of)}/ask`)
    .set(auth)
    .send({ style, traits: ['curly', 'curly', 'medium'] });
const answer = (workId: string, agree: boolean, auth = anna) =>
  ctx.http().put(`/v1/client/invib/${workId}/consent`).set(auth).send({ agree });
/** A work that waits for the client. */
async function asked(of = salon, staff = 'Nazar', style = 'taper_fade', auth = nazar) {
  const id = await visit(of, staff);
  await put(`${at(id, of)}/photo`, auth).expect(200);
  const { work } = (await ask(id, auth, style, of).expect(200)).body;
  const row = await ctx.prisma.invibWork.findUniqueOrThrow({ where: { id: work.id } });
  return { visitId: id, workId: work.id as string, photoId: row.photoId! };
}
async function shown(...args: Parameters<typeof asked>) {
  const work = await asked(...args);
  await answer(work.workId, true).expect(204);
  return work;
}

beforeEach(async () => {
  await resetState(ctx);
  salon = await makeSalon(ctx, {
    name: 'GESTALT',
    at: north(2),
    services: { [CUT]: { price: 14000, minutes: 60 } },
    staff: [
      { name: 'Nazar', does: { [CUT]: 15000 } },
      { name: 'Ilian', does: { [CUT]: null } },
    ],
  });
  owner = (await member(salon, 'owner@example.com', 'owner')).auth;
  manager = (await member(salon, 'manager@example.com', 'manager')).auth;
  for (const [name, email] of [
    ['Nazar', 'nazar@example.com'],
    ['Ilian', 'ilian@example.com'],
  ] as const) {
    const user = await member(salon, email, 'staff');
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff[name]! },
      data: { userId: user.userId },
    });
    if (name === 'Nazar') nazar = user.auth;
    else ilian = user.auth;
  }
  anna = await signIn(ANNA);
});

const details = { name: 'Anna Nowak', phone: '+48500100200', locale: 'pl', acceptTerms: true };
async function hold(staff = 'Nazar') {
  const date = new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const query = { serviceId: salon.services[CUT]!, staffId: salon.staff[staff]! };
  const free = await ctx
    .http()
    .get(`/v1/public/locations/${salon.slug}/availability`)
    .query({ ...query, from: date, to: date })
    .expect(200);
  const res = await ctx
    .http()
    .post(`/v1/public/locations/${salon.slug}/holds`)
    .send({ ...query, start: free.body.slots[0].start })
    .expect(201);
  return res.body as { holdId: string; holdToken: string };
}
async function book(invibWorkId: unknown, staff = 'Nazar') {
  const held = await hold(staff);
  const res = await ctx
    .http()
    .post(`/v1/client/holds/${held.holdId}/confirm`)
    .set(anna)
    .send({ ...details, holdToken: held.holdToken, invibWorkId });
  return { id: held.holdId, status: res.status };
}
const photos = (id: string, auth: Auth, of = salon) =>
  ctx
    .http()
    .get(`${base(of)}/appointments/${id}/photos`)
    .set(auth);
const seen = async (id: string, auth: Auth) =>
  ((await photos(id, auth).expect(200)).body.items as { id: string; url: string }[]).map(
    (p) => p.id,
  );

describe('N24: a visit booked from a work in InVib', () => {
  it('shows the photo to those who see the visit, and to nobody else', async () => {
    const work = await shown();
    const visit = await book(work.workId);
    expect(visit.status).toBe(200);
    for (const auth of [owner, manager, nazar]) {
      expect(await seen(visit.id, auth)).toEqual([work.photoId]);
    }
    const { url } = (await photos(visit.id, nazar)).body.items[0];
    await ctx.http().get(url).expect(200);
    await photos(visit.id, ilian).expect(403);
    const other = await makeSalon(ctx, {
      name: 'Inny',
      at: north(3),
      services: { [CUT]: { price: 9000, minutes: 60 } },
      staff: [{ name: 'Olga', does: { [CUT]: 9000 } }],
    });
    const stranger = (await member(other, 'other@example.com', 'owner')).auth;
    await photos(visit.id, stranger).expect(404);
    await photos(visit.id, stranger, other).expect(404);
    await photos(visit.id, {}).expect(401);
    await ctx.prisma.membership.deleteMany({ where: { user: { email: 'nazar@example.com' } } });
    await photos(visit.id, nazar).expect(404);
  });

  it('the client sees it in the visit and may take it out', async () => {
    const work = await shown();
    const visit = await book(work.workId);
    const mine = `/v1/client/appointments/${visit.id}/photos`;
    const list = await ctx.http().get(mine).set(anna).expect(200);
    expect(list.body.items).toHaveLength(1);
    const ola = await signIn('ola.client@example.com');
    await ctx.http().delete(`${mine}/${work.photoId}`).set(ola).expect(404);
    await ctx.http().delete(`${mine}/${work.photoId}`).set(anna).expect(204);
    await ctx.http().delete(`${mine}/${work.photoId}`).set(anna).expect(404);
    expect(await seen(visit.id, nazar)).toEqual([]);
    // The work itself stays in InVib.
    await ctx.http().get(`/v1/public/invib/${work.workId}`).expect(200);
  });

  it('a consent taken back hides the photo in the visits booked from it', async () => {
    const work = await shown();
    const visit = await book(work.workId);
    await answer(work.workId, false).expect(204);
    expect(await seen(visit.id, nazar)).toEqual([]);
  });

  it('books the visit also when the work is not shown, unknown or of somebody else', async () => {
    const waiting = await asked();
    const work = await shown();
    for (const [id, staff] of [
      [waiting.workId, 'Nazar'],
      ['00000000-0000-7000-8000-000000000000', 'Nazar'],
      [work.workId, 'Ilian'],
      [undefined, 'Nazar'],
    ] as const) {
      const visit = await book(id, staff);
      expect(visit.status).toBe(200);
      expect(await seen(visit.id, owner)).toEqual([]);
    }
    expect((await book('not an id')).status).toBe(400);
  });

  it('a salon the platform has stopped has no works in InVib, no new ones, and no photo in the visits', async () => {
    const work = await shown();
    const second = await shown();
    const draft = await visit();
    await put(`${at(draft)}/photo`, nazar).expect(200);
    const booked = await book(work.workId);
    const feed = async () => (await ctx.http().get('/v1/public/invib').expect(200)).body.items;
    expect(await feed()).toHaveLength(2);
    const data = { locationId: salon.locationId, version: 1, stopped: true };
    await ctx.prisma.platformAccess.create({ data: { ...data, channel: 'invib' } });

    expect(await feed()).toEqual([]);
    for (const { workId, photoId } of [work, second]) {
      await ctx.http().get(`/v1/public/invib/${workId}`).expect(404);
      await ctx.http().get(`/v1/public/photos/${photoId}`).expect(404);
    }
    expect(await seen(booked.id, nazar)).toEqual([]);
    const later = await book(second.workId);
    expect(later.status).toBe(200);
    await put(`${at(await visit())}/photo`, nazar).expect(403);
    await ask(draft).expect(403);

    await ctx.prisma.platformAccess.updateMany({ data: { stopped: false } });
    expect(await feed()).toHaveLength(2);
    expect(await seen(booked.id, nazar)).toEqual([work.photoId]);
    // It was not stored while the works were stopped.
    expect(await seen(later.id, nazar)).toEqual([]);

    // Without booking a work would lead nowhere.
    await ctx.prisma.platformAccess.create({ data: { ...data, channel: 'booking' } });
    expect(await feed()).toEqual([]);
    await ctx.http().get(`/v1/public/invib/${work.workId}`).expect(404);
  });
});
