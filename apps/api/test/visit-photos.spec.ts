import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Response } from 'supertest';
import sharp from 'sharp';
import { phoneImage, sampleImage, waitForPhotoWrites } from './profile-image';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { VisitPhotosService } from '../src/booking/visit-photos.service';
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

/** Task 80b: "Pokaż, co chcesz" — the client's example photos for a visit. */

const TZ = 'Europe/Warsaw';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};
let PNG: Buffer;
let JPEG: Buffer;
const DAY_MS = 86_400_000;

let ctx: TestContext;
let photos: VisitPhotosService;
let owner: SignedInUser;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

beforeAll(async () => {
  PNG = await sampleImage('png');
  JPEG = await sampleImage('jpeg');
  ctx = await createTestApp();
  photos = ctx.app.get(VisitPhotosService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  expect(service.body.wishPhotos).toBe(false);
  serviceId = service.body.id;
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
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

async function askPhotos(on: boolean) {
  const svc = await ctx.http().get(`${base}/services/${serviceId}`).set(owner.auth).expect(200);
  return ctx
    .http()
    .patch(`${base}/services/${serviceId}`)
    .set(owner.auth)
    .send({ version: svc.body.version, wishPhotos: on })
    .expect(200);
}

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

async function hold(hh: number): Promise<{ holdId: string; holdToken: string }> {
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh) })
    .expect(201);
  return h.body;
}

const upload = (h: { holdId: string; holdToken: string }, bytes: Buffer, type = 'image/png') =>
  ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/photos`)
    .set('X-Hold-Token', h.holdToken)
    .set('Content-Type', type)
    .send(bytes);

async function confirm(h: { holdId: string; holdToken: string }) {
  await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...CLIENT })
    .expect(202);
  const code = ctx.mail.lastTo(CLIENT.email)?.text.match(/\b(\d{6})\b/)?.[1];
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/confirm`)
    .send({ holdToken: h.holdToken, code })
    .expect(200);
  return c.body as { appointment: { id: string }; manageToken: string };
}

describe('visit photos', () => {
  it('only for services where the salon asks; the booking page says which', async () => {
    const h = await hold(10);
    expectError((await upload(h, PNG).expect(409)).body, 'PHOTOS_NOT_ASKED');
    const saved = await askPhotos(true);
    expect(saved.body.wishPhotos).toBe(true);
    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(page.body.services[0].wishPhotos).toBe(true);
    await upload(h, PNG).expect(201);
  });

  it('up to 3 pictures on the hold, with its token; the visit gets them', async () => {
    await askPhotos(true);
    const h = await hold(10);
    // Without or with a wrong token: no such hold.
    await ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/photos`)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(404);
    await upload({ ...h, holdToken: 'x'.repeat(43) }, PNG).expect(404);
    // Only real pictures.
    expectError(
      (await upload(h, Buffer.from('<svg></svg>'), 'image/svg+xml').expect(415)).body,
      'UNSUPPORTED_PHOTO',
    );
    const first = await upload(h, PNG).expect(201);
    expect(first.body).toMatchObject({ contentType: 'image/png', sizeBytes: PNG.length });
    expect(first.body.url).toMatch(
      /^\/v1\/public\/visit-photos\/[\w-]+\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    await upload(h, JPEG, 'image/jpeg').expect(201);
    const third = await upload(h, PNG).expect(201);
    expectError((await upload(h, PNG).expect(409)).body, 'TOO_MANY_PHOTOS');
    // The client takes one back.
    await ctx
      .http()
      .delete(`/v1/public/holds/${h.holdId}/photos/${third.body.id}`)
      .set('X-Hold-Token', h.holdToken)
      .expect(204);
    const listed = await ctx
      .http()
      .get(`/v1/public/holds/${h.holdId}/photos`)
      .set('X-Hold-Token', h.holdToken)
      .expect(200);
    expect(listed.body.items.map((p: { contentType: string }) => p.contentType)).toEqual([
      'image/png',
      'image/jpeg',
    ]);
    expect(listed.body.deleteAfter).toBeNull();

    // The signed link shows the picture; a changed or expired link does not.
    const picture = await ctx.http().get(first.body.url).expect(200);
    expect(picture.headers['content-type']).toBe('image/png');
    expect(Buffer.from(picture.body as Buffer)).toEqual(PNG);
    // Change the first character of the signature (to another one: it may start with 0).
    const changed = first.body.url.replace(/sig=(.)/, (_: string, c: string) =>
      c === '0' ? 'sig=1' : 'sig=0',
    );
    await ctx.http().get(changed).expect(404);
    const expired = photos.signedUrl(first.body.id, Date.now() - 2 * 60 * 60_000);
    await ctx.http().get(expired).expect(404);
    await ctx.http().get(`/v1/public/visit-photos/${first.body.id}`).expect(404);

    // Confirmed: the salon sees them; the client sees them by the visit link.
    const booked = await confirm(h);
    const forSalon = await ctx
      .http()
      .get(`${base}/appointments/${booked.appointment.id}/photos`)
      .set(owner.auth)
      .expect(200);
    expect(forSalon.body.items).toHaveLength(2);
    const end = new Date(zonedToInstant(day, 10 * 60 + 30, TZ)).getTime();
    expect(forSalon.body.deleteAfter).toBe(new Date(end + 90 * DAY_MS).toISOString());
    await ctx.http().get(forSalon.body.items[1].url).expect(200);
    // The hold's steps are over.
    await upload(h, PNG).expect(404);

    const byLink = await ctx
      .http()
      .get(`/v1/public/appointments/${booked.manageToken}/photos`)
      .expect(200);
    expect(byLink.body.items).toHaveLength(2);
    await ctx
      .http()
      .delete(`/v1/public/appointments/${booked.manageToken}/photos/${byLink.body.items[0].id}`)
      .expect(204);
    await ctx
      .http()
      .delete(`/v1/public/appointments/${booked.manageToken}/photos/${byLink.body.items[0].id}`)
      .expect(404);
    expect(
      (
        await ctx
          .http()
          .get(`${base}/appointments/${booked.appointment.id}/photos`)
          .set(owner.auth)
          .expect(200)
      ).body.items,
    ).toHaveLength(1);

    // Another salon cannot see them.
    const other = await signUp(ctx, 'other@example.com');
    const otherOrg = await createOrgWithLocation(ctx, other, 'Inny');
    await ctx
      .http()
      .get(
        `/v1/organizations/${otherOrg.orgId}/locations/${otherOrg.locationId}/appointments/${booked.appointment.id}/photos`,
      )
      .set(other.auth)
      .expect(404);
    await ctx
      .http()
      .get(`${base}/appointments/${booked.appointment.id}/photos`)
      .set(other.auth)
      .expect(404);
  });

  it('strips phone and GPS metadata before saving and serving a visit photo', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const source = await phoneImage();
    expect((await sharp(source).metadata()).exif?.includes('Test phone')).toBe(true);
    const photo = await upload(h, source, 'image/jpeg').expect(201);
    const file = await ctx.http().get(photo.body.url).expect(200);
    expect((await sharp(file.body).metadata()).exif).toBeUndefined();
    const stored = await ctx.prisma.visitPhoto.findUniqueOrThrow({ where: { id: photo.body.id } });
    expect(Buffer.from(stored.data)).toEqual(file.body);
    expect(photo.body.sizeBytes).toBe(file.body.length);
  });

  it('rejects broken, empty, disguised and oversized images without using a slot', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const huge = await sharp({
      create: { width: 6400, height: 6300, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from('<svg/>'),
      JPEG.subarray(0, 8),
      PNG.subarray(0, 50),
      huge,
    ]) {
      const result = await upload(h, bytes, 'image/jpeg');
      expect.soft(result.status).toBe(415);
      expect.soft(result.body.error?.code).toBe('UNSUPPORTED_PHOTO');
    }
    expect(await ctx.prisma.visitPhoto.count()).toBe(0);
    await upload(h, PNG).expect(201);
  });

  it('does not save a partial upload when the client disconnects', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const server: Server = ctx.app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await new Promise<void>((resolve, reject) => {
        const outgoing = request({
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          method: 'POST',
          path: `/v1/public/holds/${h.holdId}/photos`,
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': PNG.length,
            'X-Hold-Token': h.holdToken,
          },
        });
        outgoing.on('error', (error) => {
          if (!outgoing.destroyed) reject(error);
        });
        server.once('request', (incoming) => {
          incoming.once('aborted', resolve);
          incoming.once('readable', () => outgoing.destroy());
        });
        outgoing.write(PNG.subarray(0, 40));
      });
      await upload(h, PNG).expect(201);
      expect(await ctx.prisma.visitPhoto.count()).toBe(1);
    } finally {
      server.close();
    }
  });

  it('does not let a cached copy outlive deletion or the signed link', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const photo = await upload(h, PNG).expect(201);
    const file = await ctx.http().get(photo.body.url).expect(200);
    expect(file.headers['cache-control']).toContain('no-store');
    await ctx
      .http()
      .delete(`/v1/public/holds/${h.holdId}/photos/${photo.body.id}`)
      .set('X-Hold-Token', h.holdToken)
      .expect(204);
    await ctx.http().get(photo.body.url).expect(404);
  });

  it('revokes signed links and lists immediately on cancellation, before the purge', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const photo = await upload(h, PNG).expect(201);
    const booked = await confirm(h);
    await ctx.http().get(photo.body.url).expect(200);
    await ctx
      .http()
      .post(`/v1/public/appointments/${booked.manageToken}/cancel`)
      .send({})
      .expect(200);
    await ctx.http().get(photo.body.url).expect(404);
    const staff = await ctx
      .http()
      .get(`${base}/appointments/${h.holdId}/photos`)
      .set(owner.auth)
      .expect(200);
    expect(staff.body.items).toEqual([]);
    const client = await ctx
      .http()
      .get(`/v1/public/appointments/${booked.manageToken}/photos`)
      .expect(200);
    expect(client.body.items).toEqual([]);
  });

  it('revokes the signed link as soon as the hold expires', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const photo = await upload(h, PNG).expect(201);
    await ctx.prisma.appointment.update({
      where: { id: h.holdId },
      data: { holdExpiresAt: new Date() },
    });
    await ctx.http().get(photo.body.url).expect(404);
  });

  it('does not expose photos past 90 days while waiting for the next purge', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const photo = await upload(h, PNG).expect(201);
    await confirm(h);
    const endAt = new Date(Date.now() - 90 * DAY_MS);
    await ctx.prisma.appointment.update({
      where: { id: h.holdId },
      data: { startAt: new Date(endAt.getTime() - 30 * 60_000), endAt, blockedUntil: endAt },
    });
    await ctx.http().get(photo.body.url).expect(404);
  });

  it('erasing a customer removes the visit photo and its signed link', async () => {
    await askPhotos(true);
    const h = await hold(10);
    const photo = await upload(h, PNG).expect(201);
    await confirm(h);
    const endAt = new Date(Date.now() - DAY_MS);
    await ctx.prisma.appointment.update({
      where: { id: h.holdId },
      data: { startAt: new Date(endAt.getTime() - 30 * 60_000), endAt, blockedUntil: endAt },
    });
    await ctx.http().get(photo.body.url).expect(200);
    const customer = await ctx.prisma.customer.findFirstOrThrow({ where: { email: CLIENT.email } });
    await ctx
      .http()
      .post(`/v1/organizations/${customer.organizationId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
    expect(await ctx.prisma.visitPhoto.count()).toBe(0);
    await ctx.http().get(photo.body.url).expect(404);
  });

  it('accepts just one of two simultaneous uploads for the last slot', async () => {
    await askPhotos(true);
    const h = await hold(10);
    await upload(h, PNG).expect(201);
    await upload(h, JPEG).expect(201);
    // Keep both requests in flight together, even on a fast local database.
    let requests!: Promise<Response[]>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id=${h.holdId}::uuid FOR UPDATE`;
      requests = Promise.all([upload(h, PNG), upload(h, JPEG)]);
      await waitForPhotoWrites(ctx, 2);
    });
    const results = await requests;
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'TOO_MANY_PHOTOS');
    expect(await ctx.prisma.visitPhoto.count()).toBe(3);
  });

  it('rechecks the hold when it expires while the upload is in flight', async () => {
    await askPhotos(true);
    const h = await hold(10);
    let request!: Promise<Response>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id=${h.holdId}::uuid FOR UPDATE`;
      request = upload(h, PNG).then((r) => r);
      await waitForPhotoWrites(ctx, 1);
      await tx.appointment.update({ where: { id: h.holdId }, data: { holdExpiresAt: new Date() } });
    });
    const result = await request;
    expect(result.status).toBe(410);
    expectError(result.body, 'HOLD_EXPIRED');
    expect(await ctx.prisma.visitPhoto.count()).toBe(0);
  });

  it('deleted 90 days after the visit, at once for lapsed holds and cancelled visits', async () => {
    await askPhotos(true);
    const kept = await hold(10);
    await upload(kept, PNG).expect(201);
    const booked = await confirm(kept);
    const lapsed = await hold(12);
    await upload(lapsed, PNG).expect(201);
    const cancelled = await hold(14);
    await upload(cancelled, JPEG, 'image/jpeg').expect(201);
    const gone = await confirm(cancelled);
    await ctx
      .http()
      .post(`/v1/public/appointments/${gone.manageToken}/cancel`)
      .send({})
      .expect(200);

    // Nothing is due yet except the cancelled visit's photo.
    expect(await photos.purge()).toBe(1);
    // The hold lapses after 10 minutes.
    expect(await photos.purge(Date.now() + 11 * 60_000)).toBe(1);
    expect(await ctx.prisma.visitPhoto.count()).toBe(1);
    // 90 days after the visit.
    const end = new Date(zonedToInstant(day, 10 * 60 + 30, TZ)).getTime();
    expect(await photos.purge(end + 89 * DAY_MS)).toBe(0);
    expect(await photos.purge(end + 91 * DAY_MS)).toBe(1);
    expect(
      (await ctx.http().get(`/v1/public/appointments/${booked.manageToken}/photos`).expect(200))
        .body.items,
    ).toEqual([]);
  });
});

/** Task 80j: the signed-in client sees and removes their photos in "My visits" (the app). */
describe('visit photos in "My visits"', () => {
  async function signInClient(email: string): Promise<{ Authorization: string }> {
    await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
    const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
    const res = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email, code, clientType: 'mobile' })
      .expect(200);
    return { Authorization: `Bearer ${res.body.token}` };
  }

  it('lists and removes my photos until the visit starts; nobody else sees them', async () => {
    await askPhotos(true);
    const h = await hold(11);
    await upload(h, PNG).expect(201);
    await upload(h, JPEG, 'image/jpeg').expect(201);
    const booked = await confirm(h);
    const url = `/v1/client/appointments/${booked.appointment.id}/photos`;

    await ctx.http().get(url).expect(401);
    const anna = await signInClient(CLIENT.email);
    const mine = await ctx.http().get(url).set(anna).expect(200);
    expect(mine.body.items).toHaveLength(2);
    expect(mine.body.items[0].contentType).toBe('image/png');
    const end = new Date(zonedToInstant(day, 11 * 60 + 30, TZ)).getTime();
    expect(mine.body.deleteAfter).toBe(new Date(end + 90 * DAY_MS).toISOString());
    await ctx.http().get(mine.body.items[0].url).expect(200);

    // Someone else's visit looks exactly like a missing one.
    const ola = await signInClient('ola@example.com');
    expectError((await ctx.http().get(url).set(ola).expect(404)).body, 'NOT_FOUND');
    await ctx.http().delete(`${url}/${mine.body.items[0].id}`).set(ola).expect(404);

    // A photo that is not on this visit; a malformed id.
    await ctx.http().delete(`${url}/00000000-0000-4000-8000-000000000000`).set(anna).expect(404);
    await ctx.http().delete(`${url}/nope`).set(anna).expect(404);

    await ctx.http().delete(`${url}/${mine.body.items[0].id}`).set(anna).expect(204);
    await ctx.http().delete(`${url}/${mine.body.items[0].id}`).set(anna).expect(404);
    const left = await ctx.http().get(url).set(anna).expect(200);
    expect(left.body.items.map((p: { id: string }) => p.id)).toEqual([mine.body.items[1].id]);

    // Once the visit has started the specialist may still need them.
    await ctx.prisma.appointment.update({
      where: { id: booked.appointment.id },
      data: {
        startAt: new Date(Date.now() - 60_000),
        endAt: new Date(Date.now() + 29 * 60_000),
        blockedUntil: new Date(Date.now() + 29 * 60_000),
      },
    });
    expectError(
      (await ctx.http().delete(`${url}/${mine.body.items[1].id}`).set(anna).expect(409)).body,
      'TOO_LATE_TO_CHANGE',
    );
    expect((await ctx.http().get(url).set(anna).expect(200)).body.items).toHaveLength(1);
  });
});
