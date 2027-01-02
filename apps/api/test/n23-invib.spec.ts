import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../src/auth/auth.schemas';
import { ClientPushService } from '../src/client-push/client-push.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { named, stylesLike } from '../src/invib/styles';
import {
  createTestApp,
  expectError as failed,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { makeSalon, north, WARSAW, type MadeSalon } from './search-fixture';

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
type Answer = Promise<{ status: number; body: object }>;
async function expectError(request: PromiseLike<unknown>, status: number, code: string) {
  const res = (await request) as Awaited<Answer>;
  expect(res.status).toBe(status);
  failed(res.body, code);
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
const feed = async (query: object = {}) => {
  const res = await ctx.http().get('/v1/public/invib').query(query).expect(200);
  expect(registeredResponseSchema('InvibFeed').safeParse(res.body).error?.issues ?? []).toEqual([]);
  return res.body as { items: { id: string; smallUrl: string }[]; next: string | null };
};
const ids = async (query?: object) => (await feed(query)).items.map((w) => w.id);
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

describe('N23: the consent', () => {
  it('shows a work nowhere until its client agrees, and nowhere after they take it back', async () => {
    const notify = vi.spyOn(ctx.app.get(ClientPushService), 'notify');
    const id = await visit();
    const draft = (await put(`${at(id)}/photo`, nazar).expect(200)).body;
    expect(draft).toMatchObject({ canAdd: true, why: null, work: { state: 'draft' } });
    expect((await ctx.http().get('/v1/client/invib').set(anna)).body.items).toEqual([]);
    await put(`${at(id)}/before`, nazar).expect(200);
    const sent = (await ask(id).expect(200)).body;
    expect(sent).toMatchObject({
      canAdd: false,
      why: 'exists',
      work: { state: 'asked', style: 'taper_fade', traits: ['curly', 'medium'] },
    });
    expect((await ask(id, nazar, 'bob').expect(200)).body.work.style).toBe('taper_fade');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toMatchObject({
      email: ANNA,
      type: 'invib_consent',
      invibWorkId: sent.work.id,
    });
    notify.mockRestore();
    await expectError(put(`${at(id)}/before`, nazar), 409, 'WORK_EXISTS');

    const { photoId } = await ctx.prisma.invibWork.findUniqueOrThrow({
      where: { id: sent.work.id },
    });
    const open = (query = '') => ctx.http().get(`/v1/public/photos/${photoId}${query}`);
    const page = async () =>
      (await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200)).body.staff[0]
        .portfolio;
    const person = async () =>
      (
        await ctx
          .http()
          .get(`/v1/public/locations/${salon.slug}/specialists/${salon.staff['Nazar']}`)
          .expect(200)
      ).body.profile.works;
    const offer = async () =>
      (await ctx.http().post('/v1/public/offers/search').send({ q: 'Nazar' }).expect(200)).body
        .items[0];
    const nowhere = async () => {
      expect(await ids()).toEqual([]);
      await ctx.http().get(`/v1/public/invib/${sent.work.id}`).expect(404);
      for (const copy of ['', '?copy=small', '?copy=before', '?exp=9999999999&sig=00'])
        await open(copy).expect(404);
      expect(await page()).toBeUndefined();
      expect(await person()).toEqual([]);
      expect(await offer()).toMatchObject({ workPhotoUrl: null, works: [] });
    };
    await nowhere();

    // The client sees what they are asked about, by a link only they get.
    const mine = (await ctx.http().get('/v1/client/invib').set(anna).expect(200)).body;
    expect(registeredResponseSchema('ClientInvibWorks').safeParse(mine).success).toBe(true);
    expect(mine.items).toMatchObject([
      { id: sent.work.id, state: 'asked', specialistName: 'Nazar', visitDate: '2027-01-02' },
    ]);
    for (const url of [mine.items[0].url, mine.items[0].beforeUrl]) {
      const res = await ctx.http().get(url).expect(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
    const stranger = await signIn('other.client@example.com');
    expect((await ctx.http().get('/v1/client/invib').set(stranger)).body.items).toEqual([]);
    await answer(sent.work.id, true, stranger).expect(404);
    await nowhere();

    await answer(sent.work.id, true).expect(204);
    await answer(sent.work.id, true).expect(204);
    expect(await ids()).toEqual([sent.work.id]);
    expect(await page()).toHaveLength(1);
    expect((await person())[0].caption).toBe('Taper fade');
    expect((await offer()).works).toHaveLength(1);
    const small = await open('?copy=small').buffer(true).expect(200);
    expect(await sharp(small.body).metadata()).toMatchObject({ width: 480, format: 'webp' });
    expect(small.headers['cache-control']).toBe('public, max-age=300');

    await answer(sent.work.id, false).expect(204);
    await nowhere();
    const row = await ctx.prisma.invibWork.findUniqueOrThrow({ where: { id: sent.work.id } });
    expect(row).toMatchObject({ consent: 'withdrawn', approvedAt: null, photoId });
    await expectError(put(`${at(id)}/photo`, nazar), 409, 'CLIENT_REFUSED');
    await answer(sent.work.id, true).expect(204);
    expect(await ids()).toEqual([sent.work.id]);
  });

  it('asks once: a refusal is final for this visit, also after the photo is deleted', async () => {
    const { visitId, workId, photoId } = await asked();
    await answer(workId, false).expect(204);
    expect(await ids()).toEqual([]);
    await ctx
      .http()
      .delete(`${base()}/photos/portfolio/${salon.staff['Nazar']}/${photoId}`)
      .set(nazar)
      .expect(204);
    await expectError(put(`${at(visitId)}/photo`, owner), 409, 'CLIENT_REFUSED');
    expect((await ctx.http().get(at(visitId)).set(nazar).expect(200)).body).toMatchObject({
      canAdd: false,
      why: 'refused',
      work: { state: 'refused', url: null },
    });
  });

  it('needs a finished visit and a client with an account', async () => {
    const early = await visit(salon, 'Nazar', ANNA, 'confirmed');
    await expectError(put(`${at(early)}/photo`, nazar), 409, 'VISIT_NOT_DONE');
    for (const email of [null, 'no.account@example.com']) {
      const id = await visit(salon, 'Nazar', email);
      expect((await ctx.http().get(at(id)).set(nazar)).body).toMatchObject({
        canAdd: false,
        why: 'no_account',
      });
      await put(`${at(id)}/photo`, nazar).expect(200);
      await expectError(ask(id), 409, 'CLIENT_HAS_NO_ACCOUNT');
    }
    const empty = await visit();
    await ask(empty).expect(404);
    await expectError(ask(empty, nazar, 'nonsense'), 400, 'VALIDATION_ERROR');
  });

  it('two requests at once leave one work', async () => {
    const id = await visit();
    const both = await Promise.all([put(`${at(id)}/photo`, nazar), put(`${at(id)}/photo`, owner)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await ctx.prisma.photo.count()).toBe(1);
    await Promise.all([ask(id), ask(id, owner)]);
    expect(await ctx.prisma.invibWork.count({ where: { consent: 'asked' } })).toBe(1);
  });
});

describe('N23: who may do what', () => {
  it('a specialist only with their own visit, the owner and managers with any', async () => {
    const id = await visit();
    await put(`${at(id)}/photo`, ilian).expect(404);
    await ctx.http().get(at(id)).set(ilian).expect(404);
    await put(`${at(id)}/photo`, manager).expect(200);
    await ask(id, ilian).expect(404);
    await ask(id, owner).expect(200);

    const other = await makeSalon(ctx, {
      name: 'Inny',
      services: { [CUT]: { price: 100 } },
      staff: [{ name: 'Ktoś', does: { [CUT]: null } }],
    });
    const outsider = (await member(other, 'outsider@example.com', 'owner')).auth;
    for (const path of [at(id), at(id, other)]) {
      await ctx.http().get(path).set(outsider).expect(404);
      await put(`${path}/photo`, outsider).expect(404);
    }
    // Another branch of the same company the manager does not work in.
    const branch = await ctx.prisma.location.create({
      data: {
        organizationId: salon.orgId,
        name: 'Drugi',
        slug: 'drugi',
        country: 'PL',
        addressLine: 'x',
        city: 'Warszawa',
        postalCode: '00-001',
      },
    });
    await ctx
      .http()
      .get(`/v1/organizations/${salon.orgId}/locations/${branch.id}/invib/settings`)
      .set(manager)
      .expect(404);
  });

  it('the owner may look first: then the consent alone shows nothing', async () => {
    const settings = `${base()}/invib/settings`;
    for (const auth of [manager, nazar])
      await ctx.http().put(settings).set(auth).send({ review: true }).expect(403);
    await ctx.http().put(settings).set(owner).send({ review: true }).expect(200);
    expect((await ctx.http().get(settings).set(nazar)).body).toEqual({ review: true });
    const { workId, visitId } = await asked();
    const approve = (auth: Auth) =>
      ctx.http().post(`${base()}/invib/works/${workId}/approve`).set(auth);
    await expectError(approve(owner), 409, 'CLIENT_REFUSED');
    await answer(workId, true).expect(204);
    expect(await ids()).toEqual([]);
    expect((await ctx.http().get(at(visitId)).set(nazar)).body.work.state).toBe('review');
    const team = (await ctx.http().get(`${base()}/photos/portfolio`).set(owner).expect(200)).body;
    expect(team[0].works[0].invib).toEqual({ id: workId, state: 'review' });
    await ctx.http().get(team[0].works[0].url).expect(200);
    await approve(nazar).expect(403);
    await approve(manager).expect(204);
    await approve(manager).expect(204);
    expect(await ids()).toEqual([workId]);
  });
});

describe('N23: the feed', () => {
  it('finds by haircut, place and city, page by page, only what can be booked', async () => {
    const far = await makeSalon(ctx, {
      name: 'Kraków',
      city: 'Kraków',
      at: north(250),
      services: { [CUT]: { price: 9000 } },
      staff: [{ name: 'Marta', does: { [CUT]: null } }],
    });
    const marta = (await member(far, 'marta@example.com', 'owner')).auth;
    const first = await shown();
    const second = await shown(salon, 'Ilian', 'bob', owner);
    const third = await shown(far, 'Marta', 'taper_fade', marta);
    const all = [third.workId, second.workId, first.workId];
    expect(await ids()).toEqual(all);
    expect(await ids({ style: 'taper_fade' })).toEqual([third.workId, first.workId]);
    expect(await ids({ ...WARSAW, radiusKm: 5 })).toEqual([second.workId, first.workId]);
    expect(await ids({ city: 'kraków' })).toEqual([third.workId]);
    const page = await feed({ limit: 2 });
    expect(page.items.map((w) => w.id)).toEqual(all.slice(0, 2));
    expect((await feed({ limit: 2, cursor: page.next })).items.map((w) => w.id)).toEqual([
      first.workId,
    ]);
    expect(Object.keys(page.items[0]!).sort()).toEqual(['height', 'id', 'smallUrl', 'width']);
    for (const query of [{ radiusKm: 5 }, { latitude: 52 }, { style: 'x' }])
      await ctx.http().get('/v1/public/invib').query(query).expect(400);

    const res = await ctx
      .http()
      .get(`/v1/public/invib/${first.workId}`)
      .query({ locale: 'uk', ...WARSAW })
      .expect(200);
    expect(registeredResponseSchema('InvibWork').safeParse(res.body).error?.issues).toBeUndefined();
    expect(res.body).toMatchObject({
      style: { key: 'taper_fade', name: 'Тейпер фейд' },
      traits: ['Середнє', 'Кучеряве'].reverse(),
      service: { name: CUT, priceGrosze: 15000, durationMinutes: 60 },
      specialist: { name: 'Nazar', rating: null },
      salon: { name: 'GESTALT', distanceKm: 2 },
      others: [],
      similar: [],
    });
    const text = JSON.stringify(res.body);
    for (const secret of ['Anna', ANNA, '2027-01-02', first.visitId])
      expect(text).not.toContain(secret);

    const like = await shown(salon, 'Ilian', 'taper_fade', owner);
    const again = (await ctx.http().get(`/v1/public/invib/${first.workId}`)).body;
    expect(again.similar).toMatchObject([
      { id: like.workId, specialistName: 'Ilian', priceGrosze: 14000 },
    ]);
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff['Ilian']! },
      data: { active: false },
    });
    await ctx.prisma.location.update({
      where: { id: far.locationId },
      data: { onlineBookingEnabled: false },
    });
    expect(await ids()).toEqual([first.workId]);
  });

  it('knows haircuts in every language', async () => {
    for (const locale of LOCALES) {
      const { styles, traits } = named(locale);
      for (const { name } of [...styles, ...traits]) expect(name).toMatch(/\S/);
      expect(new Set(styles.map((s) => s.name)).size).toBe(styles.length);
    }
    expect(stylesLike('taper')).toEqual(['taper_fade', 'low_taper']);
    expect(stylesLike('чёлка')).toEqual(['fringe']);
    expect(stylesLike('dlugie wlosy')).toEqual(['long_hair']);
    expect(stylesLike('...')).toEqual([]);
    const res = await ctx
      .http()
      .get('/v1/public/invib/styles')
      .query({ q: 'борода', locale: 'pl' })
      .expect(200);
    expect(res.body).toEqual({ styles: [{ key: 'beard', name: 'Broda' }], traits: [] });
  });
});

describe('N23: complaints and forgetting', () => {
  const report = (photoId: string, auth = anna, more: object = {}) =>
    ctx
      .http()
      .post('/v1/client/reports')
      .set(auth)
      .send({ photoId, reason: 'no_consent', ...more });

  it('takes one complaint of a person about a photo, ten a day', async () => {
    const { photoId } = await shown();
    await ctx.http().post('/v1/client/reports').send({ photoId, reason: 'spam' }).expect(401);
    await report(photoId, anna, { text: 'x'.repeat(501) }).expect(400);
    await report(photoId, anna, { text: '  To ja  ' }).expect(204);
    await report(photoId).expect(204);
    expect(await ctx.prisma.contentReport.findMany()).toMatchObject([
      { photoId, reason: 'no_consent', text: 'To ja' },
    ]);
    const waiting = await asked(salon, 'Ilian', 'bob', owner);
    await report(waiting.photoId).expect(404);
    for (let i = 0; i < 9; i++) {
      const photo = await ctx.prisma.photo.create({
        data: {
          locationId: salon.locationId,
          contentType: 'image/jpeg',
          sizeBytes: 1,
          data: new Uint8Array(1),
        },
      });
      await report(photo.id).expect(204);
      if (i === 8) await expectError(report(salon.locationId), 404, 'NOT_FOUND');
    }
    const extra = await ctx.prisma.photo.create({
      data: {
        locationId: salon.locationId,
        contentType: 'image/jpeg',
        sizeBytes: 1,
        data: new Uint8Array(1),
      },
    });
    await expectError(report(extra.id), 429, 'RATE_LIMITED');
    await ctx.prisma.photo.update({ where: { id: photoId }, data: { hiddenAt: new Date() } });
    expect(await ids()).toEqual([]);
    await ctx.http().get(`/v1/public/photos/${photoId}`).expect(404);
  });

  it('is in the client’s download and goes away with the account', async () => {
    const { workId, photoId } = await shown();
    const file = (await ctx.http().get('/v1/client/export').set(anna).expect(200)).body;
    expect(file.invibWorks).toMatchObject([
      { specialist: 'Nazar', salon: 'GESTALT', answer: 'given' },
    ]);
    const preview = (await ctx.http().get('/v1/client/account/deletion').set(anna).expect(200))
      .body;
    await ctx
      .http()
      .post('/v1/client/account/delete')
      .set(anna)
      .send({ revision: preview.revision })
      .expect(200);
    expect(await ids()).toEqual([]);
    expect(await ctx.prisma.photo.findUnique({ where: { id: photoId } })).toBeNull();
    expect(await ctx.prisma.invibWork.findUnique({ where: { id: workId } })).toBeNull();
  });
});
