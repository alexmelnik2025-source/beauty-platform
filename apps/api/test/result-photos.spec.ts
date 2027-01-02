import sharp from 'sharp';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PhotoLinks } from '../src/booking/photo-links';
import { VisitPhotosService } from '../src/booking/visit-photos.service';
import {
  at,
  bookOnline,
  CLIENT,
  dayAhead,
  lastCode,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { phoneImage, sampleImage, waitForPhotoWrites } from './profile-image';

let ctx: TestContext;
let salon: Salon;
let appointmentId: string;
let customerId: string;
let manageToken: string;
let url: string;
let jpeg: Buffer;

beforeAll(async () => {
  ctx = await createTestApp();
  jpeg = await phoneImage();
});

afterAll(async () => {
  await ctx.app.close();
});

async function completed(id: string, endAt: Date) {
  return ctx.prisma.appointment.update({
    where: { id },
    data: { status: 'completed', startAt: new Date(+endAt - 1800000), endAt, blockedUntil: endAt },
  });
}

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  ({ appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(1), 10)));
  const visit = await completed(appointmentId, new Date(at(dayAhead(-1), 11)));
  customerId = visit.customerId!;
  url = `${salon.base}/appointments/${appointmentId}/result-photos`;
});

const upload = (
  auth = salon.owner.auth,
  query = 'label=after&consent=true',
  bytes = jpeg,
  path = url,
) => ctx.http().post(`${path}?${query}`).set(auth).set('Content-Type', 'image/jpeg').send(bytes);

it('requires explicit consent and a before/after label on every upload', async () => {
  for (const consent of ['', '&consent=false', '&consent=1', '&consent=false&consent=true']) {
    expectError(
      (await upload(undefined, 'label=after' + consent).expect(400)).body,
      'PHOTO_CONSENT_REQUIRED',
    );
  }
  await upload(undefined, 'consent=true').expect(400);
  await upload(undefined, 'label=other&consent=true').expect(400);
  await upload(undefined, undefined, Buffer.from('<svg/>')).expect(415);
  expect(await ctx.prisma.resultPhoto.count()).toBe(0);
  const first = await upload(undefined, 'label=before&consent=true').expect(201);
  await upload(undefined, 'label=after&consent=false').expect(400);
  const second = await upload().expect(201);
  expect(first.body.label).toBe('before');
  expect(second.body.label).toBe('after');
  const list = await ctx.http().get(url).set(salon.owner.auth).expect(200);
  expect(list.body.items.map((p: { label: string }) => p.label)).toEqual(['before', 'after']);
});

it('serves only signed, non-cacheable images without location metadata for one hour', async () => {
  const start = Math.floor(Date.now() / 1000);
  const { body: photo } = await upload().expect(201);
  const exp = Number(new URL(photo.url, 'https://example.invalid').searchParams.get('exp'));
  expect(exp).toBeGreaterThanOrEqual(start + 3600);
  expect(exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 3600);
  const file = await ctx.http().get(photo.url).expect(200);
  expect(file.headers['cache-control']).toBe('private, no-store');
  expect((await sharp(jpeg).metadata()).exif).toBeDefined();
  expect((await sharp(file.body).metadata()).exif).toBeUndefined();
  const saved = await ctx.prisma.resultPhoto.findUniqueOrThrow({ where: { id: photo.id } });
  expect(Buffer.from(saved.data)).toEqual(file.body);
  expect(saved.createdById).toBe(salon.owner.userId);
  expect(saved.consentAt.toISOString()).toBe(photo.createdAt);
  const links = ctx.app.get(PhotoLinks);
  for (const path of [
    photo.url.split('?')[0],
    photo.url + 'x',
    links.url('result-photo', photo.id, Date.now() - 3600000),
    links.url('visit-photo', photo.id).replace('/visit-photos/', '/result-photos/'),
    `/v1/public/photos/${photo.id}`,
  ])
    await ctx.http().get(path).expect(404);
});

it('drops unrecognized trailing location data even on a small untagged image', async () => {
  const marker = Buffer.from('GPSLatitude=52.0');
  const bytes = Buffer.concat([await sampleImage('jpeg'), marker]);
  const { body } = await upload(undefined, undefined, bytes).expect(201);
  const file = await ctx.http().get(body.url).expect(200);
  expect(Buffer.from(file.body).includes(marker)).toBe(false);
});

it('never returns results through booking, client or example-photo endpoints', async () => {
  const { body: photo } = await upload().expect(201);
  const publicVisit = `/v1/public/appointments/${manageToken}`;
  const clientVisit = `/v1/client/appointments/${appointmentId}`;
  await ctx
    .http()
    .post('/v1/client/auth/code')
    .send({ email: CLIENT.email, locale: 'pl' })
    .expect(202);
  const login = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: CLIENT.email, code: lastCode(ctx, CLIENT.email), clientType: 'mobile' })
    .expect(200);
  const client = { Authorization: 'Bearer ' + login.body.token };
  await ctx.http().get(url).expect(401);
  await ctx.http().get(url).set(client).expect(401);
  for (const res of [
    await ctx.http().get(publicVisit).expect(200),
    await ctx
      .http()
      .get(publicVisit + '/photos')
      .expect(200),
    await ctx
      .http()
      .get('/v1/public/locations/' + salon.slug)
      .expect(200),
    await ctx
      .http()
      .get(clientVisit + '/photos')
      .set(client)
      .expect(200),
    await ctx.http().get('/v1/client/appointments').set(client).expect(200),
    await ctx
      .http()
      .get(url.replace('/result-photos', '/photos'))
      .set(salon.owner.auth)
      .expect(200),
  ]) {
    expect(res.text).not.toContain(photo.id);
    expect(res.text).not.toMatch(/resultPhotos|result-photos/);
  }
});

it('uses visit permissions for the owner, manager, reception and specialist, including lost access', async () => {
  const reception = await signUp(ctx, 'reception@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: reception.userId,
      organizationId: salon.orgId,
      role: 'staff',
      staffAccess: 'reception',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  for (const user of [salon.owner, salon.manager, reception, salon.kasia]) {
    await upload(user.auth).set('Idempotency-Key', 'upload-key').expect(201);
    await ctx.http().get(url).set(user.auth).expect(200);
  }
  const where = {
    userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId },
  };
  await ctx.prisma.membership.update({
    where,
    data: { permissionOverrides: { changeOwnAppointments: false } },
  });
  await upload(salon.kasia.auth).set('Idempotency-Key', 'upload-key').expect(403);
  await ctx.http().delete(url).set(salon.kasia.auth).expect(403);
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: { staffId: salon.otherStaffId },
  });
  await ctx.http().get(url).set(salon.kasia.auth).expect(403);
  await upload(salon.kasia.auth).expect(403);
  await ctx.prisma.membership.update({
    where,
    data: { permissionOverrides: { manageAllAppointments: true } },
  });
  await upload(salon.kasia.auth).expect(201);
  await ctx.prisma.membership.delete({ where });
  await ctx.http().get(url).set(salon.kasia.auth).expect(404);
  await upload(salon.kasia.auth).expect(404);
  await ctx.http().delete(url).set(salon.kasia.auth).expect(404);
  expect(await ctx.prisma.resultPhoto.count()).toBe(5);
});

it('checks current rights again when an upload is waiting to commit', async () => {
  let request!: Promise<Response>;
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM appointment WHERE id=${appointmentId}::uuid FOR UPDATE`;
    request = upload(salon.kasia.auth).then((r) => r);
    await waitForPhotoWrites(ctx, 1);
    await tx.membership.update({
      where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
      data: { permissionOverrides: { changeOwnAppointments: false } },
    });
  });
  expect((await request).status).toBe(403);
  expect(await ctx.prisma.resultPhoto.count()).toBe(0);
});

it('isolates other branches and other organizations', async () => {
  await upload().expect(201);
  const branch = await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations`)
    .set(salon.owner.auth)
    .send({ ...LOCATION, name: 'Salon B' })
    .expect(201);
  const other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Salon C');
  for (const [path, user] of [
    [url, other],
    [url.replace(salon.locationId, branch.body.id), salon.manager],
    [url.replace(salon.locationId, branch.body.id), salon.owner],
  ] as const) {
    await ctx.http().get(path).set(user.auth).expect(404);
    await upload(user.auth, undefined, jpeg, path).expect(404);
    await ctx.http().delete(path).set(user.auth).expect(404);
  }
  expect(await ctx.prisma.resultPhoto.count()).toBe(1);
});

it('deduplicates retries and serializes simultaneous uploads for the sixth slot', async () => {
  const first = await upload().expect(201);
  expect((await upload().expect(201)).body.id).toBe(first.body.id);
  const key = 'Idempotency-Key';
  const same = await Promise.all([upload().set(key, 'picture-1'), upload().set(key, 'picture-1')]);
  expect(same.map((r) => r.status)).toEqual([201, 201]);
  expect(same[0]!.body.id).toBe(same[1]!.body.id);
  await upload(undefined, 'label=before&consent=true').set(key, 'picture-1').expect(422);
  for (let i = 2; i <= 4; i++) await upload().set(key, `picture-${i}`).expect(201);
  let requests!: Promise<Response[]>;
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM appointment WHERE id=${appointmentId}::uuid FOR UPDATE`;
    requests = Promise.all([upload().set(key, 'picture-5'), upload().set(key, 'picture-6')]);
    await waitForPhotoWrites(ctx, 2);
  });
  const results = await requests;
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expectError(results.find((r) => r.status === 409)!.body, 'TOO_MANY_PHOTOS');
  expect((await upload().expect(201)).body.id).toBe(first.body.id);
  expect(await ctx.prisma.resultPhoto.count()).toBe(6);
});

it('withdrawal deletes only this visit’s results and defeats concurrent and delayed retries', async () => {
  const { body: photo } = await upload().expect(201);
  const next = await bookOnline(ctx, salon, at(dayAhead(2), 12));
  const nextUrl = url.replace(appointmentId, next.appointmentId);
  const other = await upload(undefined, undefined, jpeg, nextUrl).expect(201);
  const example = await sampleImage('png');
  await ctx.prisma.visitPhoto.create({
    data: {
      appointmentId,
      locationId: salon.locationId,
      contentType: 'image/png',
      sizeBytes: example.length,
      data: new Uint8Array(example),
    },
  });
  await Promise.all([
    ctx.http().delete(url).set(salon.manager.auth).expect(204),
    upload(undefined, 'label=before&consent=true').expect((r) => {
      expect([201, 409]).toContain(r.status);
    }),
  ]);
  await ctx.http().delete(url).set(salon.owner.auth).expect(204);
  await upload().expect(409);
  expect((await ctx.http().get(url).set(salon.owner.auth).expect(200)).body.items).toEqual([]);
  expect(await ctx.prisma.resultPhoto.count({ where: { appointmentId } })).toBe(0);
  expect(await ctx.prisma.visitPhoto.count()).toBe(1);
  await ctx.http().get(photo.url).expect(404);
  await ctx.http().get(other.body.url).expect(200);
});

it('erasing a customer removes the bytes and prevents re-upload', async () => {
  const { body: photo } = await upload().expect(201);
  const customer = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/customers/${customerId}/anonymize`)
    .set(salon.owner.auth)
    .send({ version: customer.version })
    .expect(200);
  expect(await ctx.prisma.resultPhoto.count()).toBe(0);
  await ctx.http().get(photo.url).expect(404);
  await upload().expect(409);
});

it('uses 24 calendar months from the latest completed visit, even without photos on it', async () => {
  const { body: photo } = await upload().expect(201);
  await completed(appointmentId, new Date('2020-01-02T09:00:00Z'));
  const next = await bookOnline(ctx, salon, at(dayAhead(2), 12));
  await completed(next.appointmentId, new Date('2024-02-29T12:00:00Z'));
  const due = Date.parse('2026-02-28T12:00:00Z');
  const service = ctx.app.get(VisitPhotosService);
  expect(await service.purge(due - 1)).toBe(0);
  expect(await service.purge(due)).toBe(1);
  await ctx.http().get(photo.url).expect(404);
});

it('hides expired results before cleanup and ignores cancellations and future bookings', async () => {
  const { body: photo } = await upload().expect(201);
  await completed(appointmentId, new Date('2020-01-02T09:00:00Z'));
  await bookOnline(ctx, salon, at(dayAhead(2), 12));
  const cancelled = await bookOnline(ctx, salon, at(dayAhead(3), 12));
  await ctx.prisma.appointment.update({
    where: { id: cancelled.appointmentId },
    data: { status: 'cancelled' },
  });
  await ctx.http().get(photo.url).expect(404);
  expect((await ctx.http().get(url).set(salon.owner.auth).expect(200)).body.items).toEqual([]);
  await upload().expect(409);
  expect(await ctx.app.get(VisitPhotosService).purge()).toBe(1);
});

it('N11: lists the photos of a client by visits, colleagues’ only with the rights to history and notes', async () => {
  const list = `${salon.base}/customers/${customerId}/result-photos`;
  const read = async (auth: typeof salon.owner.auth) =>
    (await ctx.http().get(list).set(auth).expect(200)).body.visits as {
      appointmentId: string;
      mayChange: boolean;
      service: object;
      staff: { id: string };
      photos: { id: string; label: string; url: string }[];
    }[];
  expect(await read(salon.owner.auth)).toEqual([]);
  await upload(undefined, 'label=before&consent=true').expect(201);
  const { body: after } = await upload().expect(201);
  // A later visit of the same client with a colleague.
  const next = await bookOnline(ctx, salon, at(dayAhead(2), 12));
  const second = await ctx.prisma.appointment.update({
    where: { id: next.appointmentId },
    data: { staffId: salon.otherStaffId, customerId },
  });
  await upload(undefined, undefined, jpeg, url.replace(appointmentId, second.id)).expect(201);

  const ids = (visits: { appointmentId: string }[]) => visits.map((v) => v.appointmentId);
  for (const user of [salon.owner, salon.manager])
    expect(ids(await read(user.auth))).toEqual([second.id, appointmentId]);
  const [newest, own] = await read(salon.owner.auth);
  expect(newest).toMatchObject({ staff: { id: salon.otherStaffId }, mayChange: true });
  expect(own!.photos.map((p) => p.label)).toEqual(['before', 'after']);
  expect(own!.service).toEqual({ id: expect.any(String), name: expect.any(String) });
  await ctx.http().get(own!.photos[1]!.url).expect(200);

  const where = {
    userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId },
  };
  const rights = (permissionOverrides: object) =>
    ctx.prisma.membership.update({ where, data: { permissionOverrides } });
  expect(ids(await read(salon.kasia.auth))).toEqual([appointmentId]);
  // Work with every visit, or the history alone, does not open a colleague's photos.
  for (const some of [
    { manageAllAppointments: true },
    { manageAllAppointments: true, viewClientHistory: true },
    { viewClientHistory: true, viewClientNotes: true },
  ]) {
    await rights(some);
    expect(ids(await read(salon.kasia.auth))).toEqual([appointmentId]);
  }
  await rights({ manageAllAppointments: true, viewClientHistory: true, viewClientNotes: true });
  expect(ids(await read(salon.kasia.auth))).toEqual([second.id, appointmentId]);
  await rights({ changeOwnAppointments: false });
  expect(await read(salon.kasia.auth)).toMatchObject([{ mayChange: false }]);

  // Withdrawn consent: the photos of that visit are gone from the card.
  await ctx.http().delete(url).set(salon.owner.auth).expect(204);
  expect(ids(await read(salon.owner.auth))).toEqual([second.id]);
  await ctx.http().get(after.url).expect(404);

  const stranger = await signUp(ctx, 'stranger@example.com');
  const elsewhere = await createOrgWithLocation(ctx, stranger, 'Salon C');
  await ctx.http().get(list).expect(401);
  await ctx.http().get(list).set(stranger.auth).expect(404);
  await ctx
    .http()
    .get(
      `/v1/organizations/${elsewhere.orgId}/locations/${elsewhere.locationId}/customers/${customerId}/result-photos`,
    )
    .set(stranger.auth)
    .expect(404);
  const branch = await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations`)
    .set(salon.owner.auth)
    .send({ ...LOCATION, name: 'Salon B' })
    .expect(201);
  const there = list.replace(salon.locationId, branch.body.id);
  expect((await ctx.http().get(there).set(salon.owner.auth).expect(200)).body.visits).toEqual([]);
  await ctx.http().get(there).set(salon.manager.auth).expect(404);
  await ctx.prisma.membership.delete({ where });
  await ctx.http().get(list).set(salon.kasia.auth).expect(404);
});
