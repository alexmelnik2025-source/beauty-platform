import type { Response } from 'supertest';
import { phoneImage, sampleImage, waitForPhotoWrites } from './profile-image';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { detectImageType, MAX_PHOTO_BYTES } from '../src/scheduling/photos.service';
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
let orgId: string;
let locationId: string;
let base: string;

let PNG: Buffer;
let JPEG: Buffer;
let WEBP: Buffer;

beforeAll(async () => {
  PNG = await sampleImage('png', 2000);
  JPEG = await sampleImage('jpeg');
  WEBP = await sharp(JPEG).webp().toBuffer();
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

const upload = (path: string, bytes: Buffer, auth = owner.auth, type = 'image/png') =>
  ctx.http().post(path).set(auth).set('Content-Type', type).send(bytes);

async function addMember(email: string, role: 'staff' | 'manager', at = locationId) {
  const member = await signUp(ctx, email);
  await ctx.prisma.membership.create({
    data: {
      userId: member.userId,
      organizationId: orgId,
      role,
      locations: { create: [{ locationId: at }] },
    },
  });
  return member;
}

async function bookableStaff() {
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  const current = await ctx.http().get(base).set(owner.auth).expect(200);
  const loc = await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: current.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  return { staffId: staff.body.id as string, slug: loc.body.slug as string };
}

describe('detecting the picture type', () => {
  it('recognises JPEG, PNG and WebP by their first bytes and nothing else', () => {
    expect(detectImageType(JPEG)).toBe('image/jpeg');
    expect(detectImageType(PNG)).toBe('image/png');
    expect(detectImageType(WEBP)).toBe('image/webp');
    expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectImageType(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectImageType(Buffer.from('RIFF0000AVI '))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('salon photos', () => {
  it('adds, lists, serves and removes a photo; the booking page shows it', async () => {
    const { slug } = await bookableStaff();
    const added = await upload(`${base}/photos`, PNG).expect(201);
    expect(added.body).toEqual({
      id: expect.any(String),
      url: `/v1/public/photos/${added.body.id}`,
      contentType: 'image/png',
      sizeBytes: expect.any(Number),
      createdAt: expect.any(String),
    });
    // The type comes from the bytes, not from what the browser claimed.
    const jpeg = await upload(`${base}/photos`, JPEG, owner.auth, 'image/png').expect(201);
    expect(jpeg.body.contentType).toBe('image/jpeg');
    const original = await ctx.http().get(jpeg.body.url).buffer(true).expect(200);
    expect(original.body).toEqual(JPEG);

    const list = await ctx.http().get(`${base}/photos`).set(owner.auth).expect(200);
    expect(list.body.map((p: { id: string }) => p.id)).toEqual([added.body.id, jpeg.body.id]);
    expect(list.body[0]).not.toHaveProperty('data');

    const file = await ctx.http().get(added.body.url).buffer(true).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['cache-control']).toContain('immutable');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.body.length).toBe(added.body.sizeBytes);
    expect((await sharp(file.body).metadata()).width).toBe(1600);

    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(page.body.photos).toEqual([
      { id: added.body.id, url: added.body.url },
      { id: jpeg.body.id, url: jpeg.body.url },
    ]);

    await ctx.http().delete(`${base}/photos/${added.body.id}`).set(owner.auth).expect(204);
    await ctx.http().get(added.body.url).expect(404);
    await ctx.http().delete(`${base}/photos/${added.body.id}`).set(owner.auth).expect(404);
    const after = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(after.body.photos).toEqual([{ id: jpeg.body.id, url: jpeg.body.url }]);
  });

  it('strips phone metadata even from small gallery photos and portraits', async () => {
    const { staffId } = await bookableStaff();
    const source = await phoneImage();
    const gallery = await upload(`${base}/photos`, source).expect(201);
    const portrait = await ctx
      .http()
      .put(`${base}/staff/${staffId}/photo`)
      .set(owner.auth)
      .set('Content-Type', 'image/jpeg')
      .send(source)
      .expect(200);
    for (const { body } of [gallery, portrait]) {
      const file = await ctx.http().get(body.url).expect(200);
      expect.soft((await sharp(file.body).metadata()).exif).toBeUndefined();
      expect(body.sizeBytes).toBe(file.body.length);
    }
  });

  it('refuses anything that is not a JPEG, PNG or WebP picture', async () => {
    const svg = await upload(
      `${base}/photos`,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      owner.auth,
      'image/svg+xml',
    ).expect(415);
    expectError(svg.body, 'UNSUPPORTED_PHOTO');
    const json = await ctx
      .http()
      .post(`${base}/photos`)
      .set(owner.auth)
      .send({ data: PNG.toString('base64') })
      .expect(415);
    expectError(json.body, 'UNSUPPORTED_PHOTO');
    const empty = await upload(`${base}/photos`, Buffer.alloc(0)).expect(415);
    expectError(empty.body, 'UNSUPPORTED_PHOTO');
    expect(await ctx.prisma.photo.count()).toBe(0);
  });

  it('refuses a photo larger than 3 MB', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_PHOTO_BYTES)]);
    const res = await upload(`${base}/photos`, big).expect(413);
    expectError(res.body, 'PHOTO_TOO_LARGE');
    expect(await ctx.prisma.photo.count()).toBe(0);
  });

  it('keeps at most 10 photos per salon', async () => {
    for (let i = 0; i < 9; i++) await upload(`${base}/photos`, PNG).expect(201);
    const last = await Promise.all([upload(`${base}/photos`, PNG), upload(`${base}/photos`, JPEG)]);
    expect(last.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ctx.prisma.photo.count()).toBe(10);
    const res = await upload(`${base}/photos`, PNG).expect(409);
    expectError(res.body, 'TOO_MANY_PHOTOS');
  });

  it('staff can see the photos but not change them', async () => {
    const added = await upload(`${base}/photos`, PNG).expect(201);
    const member = await addMember('staff@example.com', 'staff');
    await ctx.http().get(`${base}/photos`).set(member.auth).expect(200);
    const res = await upload(`${base}/photos`, PNG, member.auth).expect(403);
    expectError(res.body, 'FORBIDDEN');
    await ctx.http().delete(`${base}/photos/${added.body.id}`).set(member.auth).expect(403);
    expect(await ctx.prisma.photo.count()).toBe(1);
  });

  it('another salon cannot see or remove the photos', async () => {
    const added = await upload(`${base}/photos`, PNG).expect(201);
    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx.http().get(`${base}/photos`).set(stranger.auth).expect(404);
    await upload(`${base}/photos`, PNG, stranger.auth).expect(404);
    // Its own location, but someone else's photo id.
    await ctx
      .http()
      .delete(
        `/v1/organizations/${other.orgId}/locations/${other.locationId}/photos/${added.body.id}`,
      )
      .set(stranger.auth)
      .expect(404);
    // A manager of another location in the same organization.
    const wola = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ name: 'Wola', addressLine: 'ul. Wolska 1', city: 'Warszawa', postalCode: '01-001' })
      .expect(201);
    const manager = await addMember('manager@example.com', 'manager', wola.body.id);
    await ctx.http().get(`${base}/photos`).set(manager.auth).expect(404);
    await ctx.http().delete(`${base}/photos/${added.body.id}`).set(manager.auth).expect(404);
    expect(await ctx.prisma.photo.count()).toBe(1);
  });

  it('an unknown or malformed photo link is 404', async () => {
    await ctx.http().get('/v1/public/photos/0b0f6f3e-2f0e-4c39-9d3c-6a1d1b7d9c11').expect(404);
    await ctx.http().get('/v1/public/photos/not-a-uuid').expect(404);
  });
});

describe('staff photos', () => {
  const replace = (staffId: string, image: Buffer) =>
    ctx
      .http()
      .put(`${base}/staff/${staffId}/photo`)
      .set(owner.auth)
      .set('Content-Type', 'image/jpeg')
      .send(image);

  it('sets, replaces and removes the portrait; staff list and booking page show it', async () => {
    const { staffId, slug } = await bookableStaff();
    const path = `${base}/staff/${staffId}/photo`;
    const first = await ctx
      .http()
      .put(path)
      .set(owner.auth)
      .set('Content-Type', 'image/jpeg')
      .send(JPEG)
      .expect(200);
    expect(first.body.contentType).toBe('image/jpeg');

    const staff = await ctx.http().get(`${base}/staff/${staffId}`).set(owner.auth).expect(200);
    expect(staff.body.photoUrl).toBe(first.body.url);
    expect(staff.body).not.toHaveProperty('photo');
    const page = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(page.body.staff[0].photoUrl).toBe(first.body.url);
    // A portrait is not one of the salon's photos.
    expect(page.body.photos).toEqual([]);

    const second = await ctx
      .http()
      .put(path)
      .set(owner.auth)
      .set('Content-Type', 'image/webp')
      .send(WEBP)
      .expect(200);
    expect(second.body.id).not.toBe(first.body.id);
    await ctx.http().get(first.body.url).expect(404);
    await ctx.http().get(second.body.url).expect(200);
    expect(await ctx.prisma.photo.count()).toBe(1);

    await ctx.http().delete(path).set(owner.auth).expect(204);
    await ctx.http().delete(path).set(owner.auth).expect(404);
    const list = await ctx.http().get(`${base}/staff`).set(owner.auth).expect(200);
    expect(list.body[0].photoUrl).toBeNull();
  });

  it('keeps the previous portrait when a replacement is truncated', async () => {
    const { staffId } = await bookableStaff();
    const first = await replace(staffId, JPEG).expect(200);
    expectError(
      (await replace(staffId, JPEG.subarray(0, 8)).expect(415)).body,
      'UNSUPPORTED_PHOTO',
    );
    await ctx.http().get(first.body.url).expect(200);
  });

  it('serializes simultaneous portrait replacements without losing the portrait', async () => {
    const { staffId } = await bookableStaff();
    const first = await replace(staffId, JPEG).expect(200);
    let requests!: Promise<Response[]>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM photo WHERE id=${first.body.id}::uuid FOR UPDATE`;
      requests = Promise.all([replace(staffId, JPEG), replace(staffId, PNG)]);
      await waitForPhotoWrites(ctx, 2);
    });
    const results = await requests;
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const portraits = await ctx.prisma.photo.findMany({ where: { staffId }, select: { id: true } });
    expect(portraits).toHaveLength(1);
    expect(results.map((r) => r.body.id)).toContain(portraits[0]!.id);
    await ctx.http().get(first.body.url).expect(404);
  });

  it('only owner and manager set portraits, only for their own staff', async () => {
    const { staffId } = await bookableStaff();
    const path = `${base}/staff/${staffId}/photo`;
    const member = await addMember('staff@example.com', 'staff');
    await ctx
      .http()
      .put(path)
      .set(member.auth)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(403);
    const manager = await addMember('manager@example.com', 'manager');
    await ctx
      .http()
      .put(path)
      .set(manager.auth)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(200);

    // A staff member of another salon, addressed through this salon's path.
    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    const foreign = await ctx
      .http()
      .post(`/v1/organizations/${other.orgId}/locations/${other.locationId}/staff`)
      .set(stranger.auth)
      .send({ displayName: 'Obcy' })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${foreign.body.id}/photo`)
      .set(owner.auth)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(404);
    await ctx
      .http()
      .put(`/v1/organizations/${other.orgId}/locations/${other.locationId}/staff/${staffId}/photo`)
      .set(stranger.auth)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(404);
    expect(await ctx.prisma.photo.count()).toBe(1);
  });
});

describe('salon profile photos', () => {
  it('keeps the selected cover first, including after another upload', async () => {
    const { slug } = await bookableStaff();
    const a = await upload(base + '/photos', PNG).expect(201);
    const b = await upload(base + '/photos', JPEG).expect(201);
    const order = (ids: string[]) =>
      ctx
        .http()
        .put(base + '/photos/order')
        .set(owner.auth)
        .send({ ids });
    await order([a.body.id, a.body.id]).expect(409);
    await order([b.body.id, a.body.id]).expect(204);
    const c = await upload(base + '/photos', PNG).expect(201);
    const profile = await ctx
      .http()
      .get(base + '/photos/profile')
      .set(owner.auth)
      .expect(200);
    expect(profile.body).toMatchObject({ cover: true, salon: true, portfolio: false });
    expect(
      (await ctx.http().get('/v1/public/locations/' + slug)).body.photos.map(
        (p: { id: string }) => p.id,
      ),
    ).toEqual([b.body.id, a.body.id, c.body.id]);
  });
  it('applies each concurrent gallery order as a whole', async () => {
    const manager = await addMember('manager@example.com', 'manager');
    const path = base + '/photos';
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await upload(path, JPEG).expect(201)).body.id);
    const orders = [
      [ids[1], ids[2], ids[0]],
      [ids[2], ids[0], ids[1]],
    ];
    await Promise.all(
      [owner, manager].map((actor, i) =>
        ctx
          .http()
          .put(path + '/order')
          .set(actor.auth)
          .send({ ids: orders[i] })
          .expect(204),
      ),
    );
    const list = await ctx.http().get(path).set(owner.auth).expect(200);
    expect(orders).toContainEqual(list.body.map((p: { id: string }) => p.id));
  });

  it('scopes square service photos and work examples to their salon and artist', async () => {
    const { slug, staffId } = await bookableStaff();
    const service = await ctx.prisma.service.findFirstOrThrow({ where: { locationId } });
    const path = base + '/photos/portfolio/' + staffId;
    const artist = await addMember('artist@example.com', 'staff');
    const manager = await addMember('manager@example.com', 'manager');
    const other = await addMember('other@example.com', 'staff');
    await ctx.prisma.staffMember.update({
      where: { id: staffId },
      data: { userId: artist.userId },
    });
    const work = (auth = artist.auth, bytes = PNG, id = service.id) =>
      upload(path + '?caption=Fade&serviceId=' + id, bytes, auth);
    await work(other.auth).expect(403);
    const outsider = await signUp(ctx, 'outside@example.com');
    const foreign = await createOrgWithLocation(ctx, outsider, 'Elsewhere');
    const foreignService = await ctx.prisma.service.create({
      data: { locationId: foreign.locationId, name: 'X', durationMinutes: 20, priceGrosze: 100 },
    });
    await work(outsider.auth).expect(404);
    await work(artist.auth, PNG, foreignService.id).expect(404);
    await work(artist.auth, Buffer.from('invalid')).expect(415);
    await work(artist.auth, Buffer.alloc(MAX_PHOTO_BYTES + 1)).expect(413);
    const setService = (auth = manager.auth) =>
      ctx
        .http()
        .put(base + '/photos/services/' + service.id)
        .set(auth)
        .set('Content-Type', 'image/png')
        .send(PNG);
    await setService(artist.auth).expect(403);
    await setService().expect(204);
    await work(manager.auth).expect(204);
    await work(owner.auth).expect(204);
    for (let i = 2; i < 19; i++) await work().expect(204);
    const last = await Promise.all([work(), work()]);
    expect(last.map((r) => r.status).sort()).toEqual([204, 409]);
    const publicPage = (
      await ctx
        .http()
        .get('/v1/public/locations/' + slug)
        .expect(200)
    ).body;
    expect(publicPage.photos).toEqual([]);
    expect(publicPage.staff[0].portfolio).toHaveLength(20);
    expect(publicPage.staff[0].portfolio[0]).toMatchObject({
      caption: 'Fade',
      serviceName: service.name,
    });
    const image = await ctx.http().get(publicPage.services[0].photoUrl).buffer(true).expect(200);
    expect(await sharp(image.body).metadata()).toMatchObject({
      width: 640,
      height: 640,
      format: 'webp',
    });
    const item = path + '/' + publicPage.staff[0].portfolio[0].id;
    await ctx.http().delete(item).set(other.auth).expect(403);
    await ctx.http().delete(item).set(artist.auth).expect(204);
  });

  it('N22: lists the works of the whole team and says whose the reader may change', async () => {
    const { staffId } = await bookableStaff();
    const service = await ctx.prisma.service.findFirstOrThrow({ where: { locationId } });
    const artist = await addMember('artist@example.com', 'staff');
    const manager = await addMember('manager@example.com', 'manager');
    await ctx.prisma.staffMember.update({
      where: { id: staffId },
      data: { userId: artist.userId },
    });
    const gone = (active: boolean, name: string) =>
      ctx.prisma.staffMember.create({ data: { locationId, displayName: name, active } });
    const colleague = await gone(true, 'Colleague');
    const former = await gone(false, 'Former');
    await gone(false, 'Former without works');
    const add = (id: string) =>
      ctx.prisma.photo.create({
        data: {
          locationId,
          artistId: id,
          exampleServiceId: service.id,
          caption: 'Fade',
          contentType: 'image/png',
          sizeBytes: PNG.length,
          data: new Uint8Array(PNG),
        },
      });
    const mine = await add(staffId);
    await add(former.id);
    const read = async (actor: { auth: Record<string, string> }) =>
      (
        await ctx
          .http()
          .get(base + '/photos/portfolio')
          .set(actor.auth)
          .expect(200)
      ).body as {
        staffId: string;
        editable: boolean;
        active: boolean;
        works: object[];
      }[];
    for (const actor of [owner, manager]) {
      const team = await read(actor);
      expect(team.map((s) => [s.staffId, s.active, s.editable, s.works.length])).toEqual([
        [staffId, true, true, 1],
        [colleague.id, true, true, 0],
        [former.id, false, true, 1],
      ]);
      expect(team[0]!.works[0]).toEqual({
        id: mine.id,
        url: '/v1/public/photos/' + mine.id,
        caption: 'Fade',
        serviceName: service.name,
        invib: null,
      });
    }
    expect((await read(artist)).map((s) => s.editable)).toEqual([true, false, false]);
    const branch = await ctx
      .http()
      .post('/v1/organizations/' + orgId + '/locations')
      .set(owner.auth)
      .send({ name: 'Second', addressLine: 'Rynek 2', city: 'Warszawa', postalCode: '00-001' });
    expect(branch.status).toBe(201);
    await ctx
      .http()
      .get(base.replace(locationId, branch.body.id) + '/photos/portfolio')
      .set(manager.auth)
      .expect(404);
    const outsider = await signUp(ctx, 'outside@example.com');
    await ctx
      .http()
      .get(base + '/photos/portfolio')
      .set(outsider.auth)
      .expect(404);
  });
});
