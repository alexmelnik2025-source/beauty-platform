import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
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
import { sampleImage } from './profile-image';

const zone = 'Europe/Warsaw';
let ctx: TestContext;
let owner: SignedInUser;
let other: SignedInUser;
let base: string;
let org: Awaited<ReturnType<typeof createOrgWithLocation>>;
let day: string;
const at = (hour: number) => new Date(zonedToInstant(day, hour * 60, zone)).toISOString();
const range = () => ({ from: day, to: day });

// These strict schemas also generate the components checked by openapi.spec.ts.
const shape = (name: string) => (res: Response) => {
  expect(res.headers['content-type']).toContain('application/json');
  registeredResponseSchema(name).parse(res.body);
};
const missing = (res: Response) => {
  expect(res.body).toEqual({
    error: { code: 'NOT_FOUND', message: expect.any(String), requestId: expect.any(String) },
  });
};
const empty = (res: Response) => {
  expect(res.text).toBe('');
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Other salon');
  org = await createOrgWithLocation(ctx, owner, 'Barber');
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  day = addDays(localToday(Date.now(), zone), 3);
});

async function team() {
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 8000, wishPhotos: true })
    .expect(201);
  const serviceId: string = service.body.id;
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [serviceId] })
    .expect(201);
  const staffId: string = staff.body.id;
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
  return { staffId, serviceId };
}

function etag(res: Response) {
  const value = res.headers.etag;
  if (!value) throw new Error('Missing calendar ETag');
  return value;
}

const calendar = (user = owner) => ctx.http().get(`${base}/calendar`).query(range()).set(user.auth);

it('returns empty and populated calendars, revalidates the private view and hides contacts from staff', async () => {
  const first = await calendar().expect(200).expect(shape('Calendar'));
  expect(first.body).toMatchObject({ staff: [], appointments: [], blocks: [], timeOff: [] });
  expect(first.headers['cache-control']).toBe('private, no-cache');
  await calendar().set('If-None-Match', etag(first)).expect(304).expect(empty);
  await calendar(other).expect(404).expect(missing);
  const ids = await team();
  const staff = await signUp(ctx, 'staff@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staff.userId,
      organizationId: org.orgId,
      role: 'staff',
      locations: { create: [{ locationId: org.locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({
    where: { id: ids.staffId },
    data: { userId: staff.userId },
  });
  const customer = { name: 'Anna', phone: '+48600100200', email: 'anna@example.com' };
  await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({ ...ids, start: at(10), customer })
    .expect(201);
  await ctx
    .http()
    .post(`${base}/staff/${ids.staffId}/time-off`)
    .set(owner.auth)
    .send({ start: `${day}T16:00`, end: `${day}T17:00` })
    .expect(201);
  const full = await calendar()
    .set('If-None-Match', etag(first))
    .expect(200)
    .expect(shape('Calendar'));
  expect(full.body).toMatchObject({ appointments: [{ customer }], timeOff: [{ note: null }] });
  const limited = await calendar(staff)
    .set('If-None-Match', etag(full))
    .expect(200)
    .expect(shape('Calendar'));
  expect(limited.body.appointments).toMatchObject([
    { customer: { name: customer.name, phone: null, email: null } },
  ]);
  expect(limited.text).not.toContain(customer.phone);
  expect(limited.text).not.toContain(customer.email);
});

it('lists, creates, reassigns and removes a single block without exposing another salon', async () => {
  const { staffId } = await team();
  const url = `${base}/time-blocks`;
  const list = () =>
    ctx.http().get(url).set(owner.auth).query(range()).expect(200).expect(shape('TimeBlockList'));
  expect((await list()).body).toEqual([]);
  const input = { staffId: null, start: at(10), end: at(11) };
  await ctx.http().get(url).set(other.auth).query(range()).expect(404).expect(missing);
  await ctx.http().post(url).set(other.auth).send(input).expect(404).expect(missing);
  const { body: block } = await ctx
    .http()
    .post(url)
    .set(owner.auth)
    .send(input)
    .expect(201)
    .expect(shape('TimeBlock'));
  expect(block).toMatchObject({ ...input, reason: null, seriesId: null });
  const item = `${url}/${block.id}`;
  const change = { staffId, reason: 'Lunch', version: block.version };
  await ctx.http().patch(item).set(other.auth).send(change).expect(404).expect(missing);
  await ctx.http().delete(item).set(other.auth).expect(404).expect(missing);
  expect((await list()).body).toEqual([block]);
  const updated = await ctx
    .http()
    .patch(item)
    .set(owner.auth)
    .send(change)
    .expect(200)
    .expect(shape('TimeBlock'));
  expect(updated.body).toMatchObject({ staffId, reason: 'Lunch', seriesId: null });
  const stale = await ctx.http().patch(item).set(owner.auth).send(change).expect(409);
  expectError(stale.body, 'VERSION_CONFLICT');
  expect((await calendar().expect(200).expect(shape('Calendar'))).body.blocks).toEqual([
    updated.body,
  ]);
  const cleared = await ctx
    .http()
    .patch(item)
    .set(owner.auth)
    .send({ version: updated.body.version, staffId: null, reason: null })
    .expect(200)
    .expect(shape('TimeBlock'));
  expect(cleared.body).toMatchObject({ staffId: null, reason: null, seriesId: null });
  await ctx.http().delete(item).set(owner.auth).expect(204).expect(empty);
  const individual = await ctx
    .http()
    .post(url)
    .set(owner.auth)
    .send({ ...input, staffId, reason: 'Lunch' })
    .expect(201)
    .expect(shape('TimeBlock'));
  expect(individual.body).toMatchObject({ staffId, reason: 'Lunch', seriesId: null });
  await ctx.http().delete(`${url}/${individual.body.id}`).set(owner.auth).expect(204).expect(empty);
  expect((await list()).body).toEqual([]);
});

it('returns weekly blocks and skipped dates and removes only the requested series', async () => {
  const { staffId, serviceId } = await team();
  const url = `${base}/time-blocks/series`;
  const input = { staffId: null, start: at(10), end: at(11), weeks: 2 };
  await ctx.http().post(url).set(other.auth).send(input).expect(404).expect(missing);
  const create = (body: object) =>
    ctx.http().post(url).set(owner.auth).send(body).expect(201).expect(shape('TimeBlockSeries'));
  const all = await create({ ...input, start: at(13), end: at(14) });
  expect(all.body).toMatchObject({
    items: [
      { staffId: null, reason: null },
      { staffId: null, reason: null },
    ],
    skippedDates: [],
  });
  await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({ staffId, serviceId, start: at(10), customer: { name: 'Anna', phone: '+48600100200' } })
    .expect(201);
  const partial = await create({ ...input, staffId, reason: 'Lunch' });
  expect(partial.body).toMatchObject({
    items: [{ staffId, reason: 'Lunch', seriesId: partial.body.seriesId, date: addDays(day, 7) }],
    skippedDates: [day],
  });
  const item = `${url}/${all.body.seriesId}`;
  await ctx.http().delete(item).set(other.auth).expect(404).expect(missing);
  await ctx.http().delete(item).set(owner.auth).expect(204).expect(empty);
  const remaining = await ctx
    .http()
    .get(`${base}/time-blocks`)
    .query({ from: day, to: addDays(day, 7) })
    .set(owner.auth)
    .expect(200)
    .expect(shape('TimeBlockList'));
  expect(remaining.body).toEqual(partial.body.items);
});

it('keeps photo lists private through hold, confirmation and deletion, serving only the signed image', async () => {
  const ids = await team();
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  const { body: hold } = await ctx
    .http()
    .post(`/v1/public/locations/${org.slug}/holds`)
    .send({ ...ids, start: at(10) })
    .expect(201);
  const root = `/v1/public/holds/${hold.holdId}`;
  const photos = `${root}/photos`;
  const headers = { 'X-Hold-Token': hold.holdToken };
  const list = () =>
    ctx.http().get(photos).set(headers).expect(200).expect(shape('VisitPhotoList'));
  await ctx.http().get(photos).expect(404).expect(missing);
  expect((await list()).body).toEqual({ items: [], deleteAfter: null });
  const png = await sampleImage('png');
  const upload = () => ctx.http().post(photos).set('Content-Type', 'image/png').send(png);
  await upload().expect(404).expect(missing);
  const { body: photo } = await upload().set(headers).expect(201).expect(shape('VisitPhoto'));
  expect(photo).toMatchObject({ contentType: 'image/png', sizeBytes: png.length });
  const item = `${photos}/${photo.id}`;
  await ctx.http().delete(item).expect(404).expect(missing);
  expect((await list()).body).toMatchObject({ items: [{ id: photo.id }], deleteAfter: null });
  const file = await ctx.http().get(photo.url).expect(200);
  expect(file.headers).toMatchObject({
    'content-type': 'image/png',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  });
  expect(file.body).toEqual(png);
  await ctx.http().delete(item).set(headers).expect(204).expect(empty);
  await ctx.http().get(photo.url).expect(404).expect(missing);
  const { body: kept } = await upload().set(headers).expect(201).expect(shape('VisitPhoto'));
  const client = {
    name: 'Anna',
    phone: '+48600100200',
    email: 'anna@example.com',
    locale: 'pl',
    acceptTerms: true,
  };
  const { holdToken } = hold;
  await ctx
    .http()
    .post(`${root}/code`)
    .send({ ...client, holdToken })
    .expect(202);
  const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
  const { body: visit } = await ctx
    .http()
    .post(`${root}/confirm`)
    .send({ holdToken, code })
    .expect(200);
  const salon = `${base}/appointments/${visit.appointment.id}/photos`;
  const link = `/v1/public/appointments/${visit.manageToken}/photos`;
  const readSalon = () =>
    ctx.http().get(salon).set(owner.auth).expect(200).expect(shape('VisitPhotoList'));
  const readLink = () => ctx.http().get(link).expect(200).expect(shape('VisitPhotoList'));
  await ctx.http().get(salon).set(other.auth).expect(404).expect(missing);
  const invalid = '/v1/public/appointments/invalid/photos';
  await ctx.http().get(invalid).expect(404).expect(missing);
  await ctx.http().delete(`${invalid}/${kept.id}`).expect(404).expect(missing);
  const deleteAfter = new Date(zonedToInstant(day, 630, zone) + 90 * 86400000).toISOString();
  for (const read of [readLink, readSalon]) {
    const res = await read();
    expect(res.body).toMatchObject({ items: [{ id: kept.id }], deleteAfter });
    for (const value of [client.email, client.phone, holdToken, visit.manageToken])
      expect(res.text).not.toContain(value);
  }
  await ctx.http().delete(`${link}/${kept.id}`).expect(204).expect(empty);
  for (const read of [readLink, readSalon])
    expect((await read()).body).toEqual({ items: [], deleteAfter });
  await ctx.http().get(kept.url).expect(404).expect(missing);
});
