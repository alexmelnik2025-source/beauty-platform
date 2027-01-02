import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIRMED_FOR_MS } from '../src/admin/platform-admin.guard';
import { LOCALES } from '../src/auth/auth.schemas';
import { noticeWords } from '../src/complaints/notice-words';
import { registeredResponseSchema } from '../src/common/openapi';
import {
  createTestApp,
  expectError as failed,
  openPanel,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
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
let anna: Auth;
let admin: Auth;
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
const reports = (of = salon) => `/v1/organizations/${of.orgId}/locations/${of.locationId}/reports`;
const complain = (body: object, auth = anna) =>
  ctx
    .http()
    .post('/v1/client/reports')
    .set(auth)
    .send({ reason: 'false_content', ...body });
const list = async (decided = false) =>
  (await ctx.http().get('/v1/admin/reports').query({ decided }).set(admin).expect(200)).body
    .items as {
    id: string;
    updatedAt: string;
    status: string;
    photoUrl: string;
    notified: boolean;
  }[];
const decide = (one: { id: string; updatedAt: string }, body: object, auth = admin) =>
  ctx
    .http()
    .post(`/v1/admin/reports/${one.id}/decision`)
    .set(auth)
    .send({ seen: one.updatedAt, ...body });
const HIDE = { hide: true, reason: 'offensive', note: 'Wulgarne słowa' };
const reviews = async () =>
  (await ctx.http().get(`/v1/public/locations/${salon.slug}/reviews`)).body;
async function review(more: object = {}) {
  const id = await visit();
  return ctx.prisma.visitReview.create({
    data: {
      appointmentId: id,
      locationId: salon.locationId,
      staffId: salon.staff['Nazar']!,
      rating: 1,
      text: 'Okropne',
      ...more,
    },
  });
}
const photo = (data: object = {}) =>
  ctx.prisma.photo.create({
    data: {
      locationId: salon.locationId,
      contentType: 'image/jpeg',
      sizeBytes: jpeg.length,
      data: new Uint8Array(jpeg),
      ...data,
    },
  });
const letter = (to: string) => {
  const mail = ctx.mail.lastTo(to)!;
  return { ...mail, token: mail.text.match(/\/content\/(\S+)/)![1]! };
};
const answerTo = (token: string, text: string) =>
  ctx.http().put(`/v1/public/content-decisions/${token}/answer`).send({ text });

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
  }
  anna = await signIn(ANNA);
  const platform = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, platform);
  admin = platform.auth;
  await ctx.prisma.reviewSettings.create({
    data: { locationId: salon.locationId, enabled: true },
  });
});

describe('N97: a review', () => {
  it('is hidden after a complaint, its author answers, and the last word is the platform’s', async () => {
    const row = await review();
    await complain({ reviewId: row.id, text: 'To nieprawda' }).expect(204);
    await complain({ reviewId: row.id }).expect(204);
    for (const auth of [owner, owner, manager])
      await ctx
        .http()
        .post(reports())
        .set(auth)
        .send({ reviewId: row.id, reason: 'spam' })
        .expect(204);
    const [one, ...more] = await list();
    expect(more).toEqual([]);
    expect(one).toMatchObject({
      kind: 'review',
      status: 'open',
      salonName: 'GESTALT',
      text: 'Okropne',
      rating: 1,
      count: 3,
      reports: [
        { reason: 'spam', by: 'salon' },
        { reason: 'spam', by: 'salon' },
        { reason: 'false_content', by: 'client', text: 'To nieprawda' },
      ],
    });
    // Who complained is not told.
    expect(JSON.stringify(one)).not.toMatch(/@example|personId|userId/i);

    await decide(one!, { hide: true }).expect(400);
    expect((await decide(one!, HIDE).expect(200)).body).toMatchObject({
      status: 'hidden',
      notified: true,
    });
    expect(await reviews()).toMatchObject({ count: 0, items: [] });
    const page = (await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200)).body;
    expect(JSON.stringify(page)).not.toContain('Okropne');
    const own = (
      await ctx.http().get(reports().replace('/reports', '/reviews')).set(owner).expect(200)
    ).body;
    expect(own.items).toMatchObject([{ id: row.id, hidden: true }]);
    const kept = await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: row.id } });
    expect(kept.updatedAt).toEqual(row.updatedAt);

    const { token, subject, text } = letter(ANNA);
    expect(subject).toBe('Ukryliśmy opinię: GESTALT');
    expect(text).toContain('Powód: Obraźliwe treści\nWulgarne słowa');
    const mails = ctx.mail.sent.length;
    await decide(one!, HIDE).expect(200);
    expect(ctx.mail.sent).toHaveLength(mails);

    const told = (await ctx.http().get(`/v1/public/content-decisions/${token}`).expect(200)).body;
    expect(registeredResponseSchema('ContentDecision').safeParse(told).success).toBe(true);
    expect(told).toMatchObject({ kind: 'review', text: 'Okropne', canAnswer: true, answer: null });
    expect(Date.parse(told.answerUntil) - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    await ctx
      .http()
      .get(`/v1/public/content-decisions/${one!.id}.${'0'.repeat(32)}`)
      .expect(404);
    await ctx.http().get('/v1/public/content-decisions/nonsense').expect(404);

    await answerTo(token, ' ').expect(400);
    await answerTo(token, 'x'.repeat(501)).expect(400);
    await answerTo(token, 'Poprawię').expect(200);
    await answerTo(token, 'Tak było').expect(200);
    const [answered] = await list();
    expect(answered).toMatchObject({ status: 'answered', answer: 'Tak było' });
    await expectError(decide(one!, HIDE), 409, 'VERSION_CONFLICT');
    expect((await decide(answered!, HIDE).expect(200)).body).toMatchObject({
      status: 'closed',
      answer: 'Tak było',
    });
    await expectError(answerTo(token, 'Jeszcze raz'), 409, 'ANSWER_CLOSED');
    expect(await list()).toEqual([]);
    const [done] = await list(true);
    await decide(done!, { hide: false }).expect(200);
    expect(await reviews()).toMatchObject({ count: 1, average: 1 });
    expect((await ctx.http().get(`/v1/public/content-decisions/${token}`)).body.status).toBe(
      'kept',
    );
    expect(await ctx.prisma.auditLog.count({ where: { action: 'content.decided' } })).toBe(3);
  });

  it('that was kept comes back only with a new person’s complaint', async () => {
    const row = await review();
    await complain({ reviewId: row.id }).expect(204);
    const [one] = await list();
    await decide(one!, { hide: false }).expect(200);
    await complain({ reviewId: row.id }).expect(204);
    expect(await list()).toEqual([]);
    expect(await reviews()).toMatchObject({ count: 1 });
    await complain({ reviewId: row.id }, await signIn('other.client@example.com')).expect(204);
    expect(await list()).toMatchObject([{ id: one!.id, status: 'open', count: 2 }]);
  });

  it('can be answered for 14 days', async () => {
    await complain({ reviewId: (await review()).id }).expect(204);
    const [one] = await list();
    await decide(one!, HIDE).expect(200);
    await ctx.prisma.contentCase.update({
      where: { id: one!.id },
      data: { answerUntil: new Date(Date.now() - 1000) },
    });
    const { token } = letter(ANNA);
    expect((await ctx.http().get(`/v1/public/content-decisions/${token}`)).body.canAnswer).toBe(
      false,
    );
    await expectError(answerTo(token, 'Za późno'), 409, 'ANSWER_CLOSED');
    // Nothing is deleted when nobody answers.
    expect(await ctx.prisma.visitReview.count()).toBe(1);
  });
});

describe('N97: a photo', () => {
  it('leaves every public page, and the salon and the specialist are told', async () => {
    const gallery = await photo();
    const work = await photo({ artistId: salon.staff['Nazar'], caption: 'Fade' });
    for (const { id } of [gallery, work]) {
      await complain({ photoId: id, reason: 'not_own' }).expect(204);
      const [one] = await list();
      await ctx.http().get(one!.photoUrl).expect(200);
      await decide(one!, { hide: true, reason: 'not_own' }).expect(200);
      await ctx.http().get(`/v1/public/photos/${id}`).expect(404);
      await complain({ photoId: id }, await signIn('other.client@example.com')).expect(404);
      await ctx
        .http()
        .get((await list(true))[0]!.photoUrl)
        .expect(200);
      expect(ctx.mail.lastTo('owner@example.com')!.subject).toBe('Ukryliśmy zdjęcie: GESTALT');
      expect(ctx.mail.lastTo('manager@example.com')!.text).toContain('Cudza praca lub treść');
      expect(!!ctx.mail.lastTo('nazar@example.com')?.subject.startsWith('Ukryliśmy')).toBe(
        id === work.id,
      );
      expect(ctx.mail.lastTo(ANNA)!.subject).not.toContain('Ukryliśmy');
    }
    const page = (await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200)).body;
    expect(page.photos).toEqual([]);
    for (const { id } of [gallery, work]) expect(JSON.stringify(page)).not.toContain(id);
    const own = (
      await ctx.http().get(reports().replace('/reports', '/photos')).set(owner).expect(200)
    ).body;
    await ctx.http().get(own[0].url).expect(200);
    expect(await ctx.prisma.photo.count()).toBe(2);
    expect(nazar).toBeDefined();
  });

  it('a decision needs the second step made just now', async () => {
    const row = await review();
    await complain({ reviewId: row.id }).expect(204);
    const [one] = await list();
    await ctx.prisma.panelSession.updateMany({
      data: { confirmedAt: new Date(Date.now() - CONFIRMED_FOR_MS - 1_000) },
    });
    for (const body of [HIDE, { hide: false }]) {
      failed((await decide(one!, body).expect(403)).body, 'PANEL_CONFIRM');
    }
    expect((await list())[0]!.status).toBe('open');
    await ctx.prisma.panelSession.updateMany({ data: { confirmedAt: new Date() } });
    await decide(one!, HIDE).expect(200);
  });

  it('a letter that did not go out is sent by the same decision', async () => {
    await complain({ photoId: (await photo()).id }).expect(204);
    const [one] = await list();
    const send = vi.spyOn(ctx.mail, 'send').mockRejectedValue(new Error('down'));
    expect((await decide(one!, HIDE).expect(200)).body).toMatchObject({
      status: 'hidden',
      notified: false,
    });
    send.mockRestore();
    expect((await decide(one!, HIDE).expect(200)).body.notified).toBe(true);
    expect(letter('owner@example.com').token).toContain(one!.id);
  });

  it('of a product, a service or a person is not complained about here', async () => {
    for (const data of [
      { staffId: salon.staff['Nazar'] },
      { serviceId: salon.services[CUT] },
      { staged: true },
    ])
      await complain({ photoId: (await photo(data)).id }).expect(404);
  });
});

describe('N97: who may do what', () => {
  it('the salon complains only about its own public reviews; specialists do not', async () => {
    const row = await review();
    const secret = await review({ private: true });
    const send = (auth: Auth, id = row.id, of = salon) =>
      ctx.http().post(reports(of)).set(auth).send({ reviewId: id, reason: 'spam' });
    await send(nazar).expect(403);
    await send(owner, secret.id).expect(404);
    await complain({ reviewId: secret.id }).expect(404);
    const other = await makeSalon(ctx, { name: 'Inny', services: {}, staff: [] });
    const outsider = (await member(other, 'outsider@example.com', 'owner')).auth;
    await send(outsider).expect(404);
    await send(outsider, row.id, other).expect(404);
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
    await send(manager, row.id, { ...salon, locationId: branch.id }).expect(404);
    await send(owner, row.id, { ...salon, locationId: branch.id }).expect(404);
    expect(await ctx.prisma.contentReport.count()).toBe(0);
  });

  it('ten complaints a day from one person', async () => {
    for (let i = 0; i < 10; i++)
      await ctx
        .http()
        .post(reports())
        .set(owner)
        .send({ reviewId: (await review()).id, reason: 'spam' })
        .expect(204);
    await expectError(
      ctx
        .http()
        .post(reports())
        .set(owner)
        .send({ reviewId: (await review()).id, reason: 'spam' }),
      429,
      'RATE_LIMITED',
    );
  });

  it('the list is the administrator’s, with the second step', async () => {
    await complain({ reviewId: (await review()).id }).expect(204);
    const [one] = await list();
    for (const auth of [owner, manager, nazar]) {
      await ctx.http().get('/v1/admin/reports').set(auth).expect(404);
      await decide(one!, HIDE, auth).expect(404);
    }
    await ctx.http().get('/v1/admin/reports').set(anna).expect(401);
    await ctx.prisma.panelSession.deleteMany();
    await expectError(ctx.http().get('/v1/admin/reports').set(admin), 403, 'PANEL_LOCKED');
  });

  it('the letter is ready in every language', () => {
    for (const locale of LOCALES) {
      const w = noticeWords[locale];
      expect(w.until).toContain('{date}');
      expect(Object.values(w.reasons).filter(Boolean)).toHaveLength(6);
    }
  });
});
