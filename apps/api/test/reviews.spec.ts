import { deliverPush } from './audit-notif-helpers';
import { clientResponse } from './client-contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 165b: reviews after the visit — switched on by the salon, one per visit that took place. */

const TZ = 'Europe/Warsaw';
const DAY_MS = 86_400_000;
const client = (email: string, name = 'Anna Kowalska') => ({
  name,
  phone: '+48 600 100 200',
  email,
  locale: 'pl',
  acceptTerms: true,
});
const ANNA = client('anna.client@example.com');
const BOB = client('bob.client@example.com', 'Bob Nowak');

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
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
  ({ orgId, locationId, slug } = org);
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const ids: string[] = [];
  for (const displayName of ['Kasia', 'Ola']) {
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName, serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${staff.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    ids.push(staff.body.id);
  }
  [kasiaId, olaId] = ids as [string, string];
  const loc = await ctx.http().get(base).set(owner.auth);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

/** Books online and returns the visit id and its "manage" token. */
async function book(hh: number, staffId = kasiaId, who = ANNA) {
  const start = new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({ holdToken: h.body.holdToken, ...who })
    .expect(202);
  const code = ctx.mail.lastTo(who.email)?.text.match(/\b(\d{6})\b/)?.[1];
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code })
    .expect(200);
  return { id: c.body.appointment.id as string, token: c.body.manageToken as string };
}

/** Moves a visit into the past (ended `daysAgo` days ago) with the given status. */
async function tookPlace(
  id: string,
  daysAgo: number,
  status: 'completed' | 'confirmed' | 'no_show' | 'cancelled' = 'completed',
) {
  const end = new Date(Date.now() - daysAgo * DAY_MS);
  const start = new Date(end.getTime() - 30 * 60_000);
  await ctx.prisma.appointment.update({
    where: { id },
    data: { startAt: start, endAt: end, blockedUntil: end, status },
  });
  // The "manage" link stays valid in these tests.
  await ctx.prisma.appointmentAccessToken.updateMany({
    where: { appointmentId: id },
    data: { expiresAt: new Date(Date.now() + 30 * DAY_MS) },
  });
}

async function switchOn(requestHours = 3) {
  const current = await ctx.http().get(`${base}/review-settings`).set(owner.auth).expect(200);
  return ctx
    .http()
    .put(`${base}/review-settings`)
    .set(owner.auth)
    .send({ version: current.body.version, enabled: true, requestHours })
    .expect(200);
}

const review = (token: string, body: object, status = 200) =>
  ctx.http().put(`/v1/public/appointments/${token}/review`).send(body).expect(status);

async function signIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

describe('review settings', () => {
  it('are off until the salon saves them; versioned; checked by the API; logged', async () => {
    const off = await ctx.http().get(`${base}/review-settings`).set(owner.auth).expect(200);
    expect(off.body).toEqual({ enabled: false, requestHours: 2, version: 0 });

    const bad = await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: 0, enabled: true, requestHours: 0 })
      .expect(400);
    expectError(bad.body, 'VALIDATION_ERROR');

    const on = await switchOn(5);
    expect(on.body).toEqual({ enabled: true, requestHours: 5, version: 1 });

    const stale = await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: 0, enabled: false, requestHours: 5 })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');

    const log = await ctx.prisma.auditLog.findMany({
      where: { action: 'location.review_settings_set' },
    });
    expect(log).toHaveLength(1);
    expect(log[0]!.metadata).toEqual({ fields: ['enabled', 'requestHours'] });
  });

  it('only owners and managers of the location; another salon sees nothing', async () => {
    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.http().get(`${base}/review-settings`).set(kasia.auth).expect(403);
    await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(kasia.auth)
      .send({ version: 0, enabled: true, requestHours: 2 })
      .expect(403);

    const other = await signUp(ctx, 'other@example.com');
    const theirs = await createOrgWithLocation(ctx, other, 'Other');
    await ctx
      .http()
      .get(`/v1/organizations/${theirs.orgId}/locations/${locationId}/review-settings`)
      .set(other.auth)
      .expect(404);
    await ctx.http().get(`${base}/reviews`).set(other.auth).expect(404);
  });
});

describe('writing a review', () => {
  it('keeps a single review when the client sends it twice in parallel', async () => {
    await switchOn();
    const visit = await book(10);
    await tookPlace(visit.id, 1);
    await Promise.all([review(visit.token, { rating: 5 }), review(visit.token, { rating: 5 })]);
    expect(await ctx.prisma.visitReview.count({ where: { appointmentId: visit.id } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { type: 'review.new' } })).toBe(1);
  });

  it('only after the visit took place, while the salon collects reviews, for 30 days', async () => {
    const visit = await book(10);
    // Before the visit.
    const before = await ctx.http().get(`/v1/public/appointments/${visit.token}/review`);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ canReview: false, reviewUntil: null, review: null });

    await tookPlace(visit.id, 1);
    // The salon does not collect reviews yet.
    expectError((await review(visit.token, { rating: 5 }, 409)).body, 'REVIEW_NOT_POSSIBLE');

    await switchOn();
    const open = await ctx.http().get(`/v1/public/appointments/${visit.token}/review`).expect(200);
    expect(open.body.canReview).toBe(true);
    expect(new Date(open.body.reviewUntil).getTime()).toBeGreaterThan(Date.now() + 28 * DAY_MS);

    const written = await review(visit.token, { rating: 5, text: '  Super strzyżenie!  ' });
    expect(written.body.review).toMatchObject({ rating: 5, text: 'Super strzyżenie!' });

    // Changing it keeps one review; an empty text removes the words.
    const changed = await review(visit.token, { rating: 4, text: '' });
    expect(changed.body.review).toMatchObject({ rating: 4, text: null });
    expect(await ctx.prisma.visitReview.count()).toBe(1);

    expectError((await review(visit.token, { rating: 6 }, 400)).body, 'VALIDATION_ERROR');
    expectError((await review(visit.token, { rating: 0 }, 400)).body, 'VALIDATION_ERROR');
    expectError(
      (await review(visit.token, { rating: 3, text: 'x'.repeat(1001) }, 400)).body,
      'VALIDATION_ERROR',
    );

    // 31 days later — too late; the review stays.
    await tookPlace(visit.id, 31);
    const late = await ctx.http().get(`/v1/public/appointments/${visit.token}/review`).expect(200);
    expect(late.body).toMatchObject({ canReview: false, review: { rating: 4 } });
    expectError((await review(visit.token, { rating: 1 }, 409)).body, 'REVIEW_NOT_POSSIBLE');
  });

  it('a past visit still "confirmed" counts; no-shows and cancelled visits do not', async () => {
    await switchOn();
    const confirmed = await book(10);
    const noShow = await book(11);
    const cancelled = await book(12);
    await tookPlace(confirmed.id, 1, 'confirmed');
    await tookPlace(noShow.id, 1, 'no_show');
    await tookPlace(cancelled.id, 1, 'cancelled');
    await review(confirmed.token, { rating: 5 });
    expectError((await review(noShow.token, { rating: 1 }, 409)).body, 'REVIEW_NOT_POSSIBLE');
    expectError((await review(cancelled.token, { rating: 1 }, 409)).body, 'REVIEW_NOT_POSSIBLE');
  });

  it('task 609: a finished visit the salon never approved (cancellation guard) did not take place', async () => {
    await switchOn();
    const unanswered = await book(10);
    await tookPlace(unanswered.id, 1, 'confirmed');
    await ctx.prisma.appointment.update({
      where: { id: unanswered.id },
      data: { approvalRequestedAt: new Date(Date.now() - 2 * DAY_MS) },
    });
    const form = await ctx.http().get(`/v1/public/appointments/${unanswered.token}/review`);
    expect(form.body).toMatchObject({ canReview: false, review: null });
    expectError((await review(unanswered.token, { rating: 1 }, 409)).body, 'REVIEW_NOT_POSSIBLE');
    // Once the salon approves it, the visit counts like any other.
    await ctx.prisma.appointment.update({
      where: { id: unanswered.id },
      data: { approvalRequestedAt: null },
    });
    await review(unanswered.token, { rating: 5 });
  });

  it('keeps a review and its stars after a later no-show, but hides a cancelled visit', async () => {
    await switchOn();
    const kept = await book(10, kasiaId);
    const noShow = await book(11, kasiaId, BOB);
    const cancelled = await book(12, olaId, client('ewa@example.com'));
    await tookPlace(kept.id, 1, 'confirmed');
    await tookPlace(noShow.id, 2, 'confirmed');
    await tookPlace(cancelled.id, 3, 'confirmed');
    await review(kept.token, { rating: 5 });
    await review(noShow.token, { rating: 1, text: 'Nie było mnie' });
    await review(cancelled.token, { rating: 1 });
    const before = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(before.body).toMatchObject({ count: 3, average: 2.3 });

    // The salon marks the no-show and cancels the other visit after the reviews were written.
    await ctx.prisma.appointment.update({ where: { id: noShow.id }, data: { status: 'no_show' } });
    await ctx.prisma.appointment.update({
      where: { id: cancelled.id },
      data: { status: 'cancelled', cancelledAt: new Date() },
    });

    const page = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(page.body).toMatchObject({ count: 2, average: 3, stars: [1, 0, 0, 0, 1] });
    expect(page.body.staff).toEqual([
      { staffId: kasiaId, displayName: 'Kasia', count: 2, average: 3 },
    ]);
    expect(page.body.items.map((r: { rating: number }) => r.rating)).toEqual([1, 5]);
    expect(page.body.items[0].text).toBe('Nie było mnie');
    const salonPage = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(
      salonPage.body.staff.map((s: { id: string; rating: number | null; reviewCount: number }) => [
        s.id,
        s.rating,
        s.reviewCount,
      ]),
    ).toEqual([
      [kasiaId, 3, 2],
      [olaId, null, 0],
    ]);
    const directory = await ctx.http().get('/v1/public/locations').expect(200);
    expect(directory.body.items.find((s: { slug: string }) => s.slug === slug)).toMatchObject({
      rating: 3,
      reviewCount: 2,
    });

    // The salon still sees all three in its own list (to answer or to know what happened).
    const cabinet = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    expect(cabinet.body.count).toBe(3);
    // The client of the no-show cannot change the review any more.
    expectError((await review(noShow.token, { rating: 5 }, 409)).body, 'REVIEW_NOT_POSSIBLE');
  });

  it('a made-up link is 404', async () => {
    await ctx.http().get('/v1/public/appointments/nope/review').expect(404);
    await review('nope', { rating: 5 }, 404);
  });

  it('«Oceń» in «Historia»: canRate only for visits that can be reviewed and have no review', async () => {
    const fresh = await book(10);
    const reviewed = await book(11);
    const old = await book(12);
    const noShow = await book(13);
    const coming = await book(14);
    await tookPlace(fresh.id, 1);
    await tookPlace(reviewed.id, 2);
    await tookPlace(old.id, 31);
    await tookPlace(noShow.id, 3, 'no_show');
    const anna = await signIn(ANNA.email);
    const canRate = async (scope: 'past' | 'upcoming') => {
      const res = await ctx
        .http()
        .get('/v1/client/appointments')
        .query({ scope })
        .set(anna)
        .expect(200);
      return Object.fromEntries(
        res.body.items.map((a: { id: string; canRate: boolean }) => [a.id, a.canRate]),
      );
    };
    // The salon does not collect reviews: nothing to rate.
    expect(Object.values(await canRate('past'))).toEqual([false, false, false, false]);

    await switchOn();
    await review(reviewed.token, { rating: 5 });
    expect(await canRate('past')).toEqual({
      [fresh.id]: true,
      [reviewed.id]: false,
      [old.id]: false,
      [noShow.id]: false,
    });
    expect(await canRate('upcoming')).toEqual({ [coming.id]: false });
    // The visit card says the same; once reviewed, the button goes.
    const card = await ctx.http().get(`/v1/client/appointments/${fresh.id}`).set(anna).expect(200);
    expect(card.body.canRate).toBe(true);
    await review(fresh.token, { rating: 4 });
    const after = await ctx.http().get(`/v1/client/appointments/${fresh.id}`).set(anna).expect(200);
    expect(after.body.canRate).toBe(false);
  });

  it('in the client app: only my own visits', async () => {
    await switchOn();
    const mine = await book(10);
    const bobs = await book(11, kasiaId, BOB);
    await tookPlace(mine.id, 2);
    await tookPlace(bobs.id, 2);
    const anna = await signIn(ANNA.email);

    await ctx.http().get(`/v1/client/appointments/${mine.id}/review`).expect(401);
    const got = await ctx
      .http()
      .get(`/v1/client/appointments/${mine.id}/review`)
      .set(anna)
      .expect(200);
    expect(got.body).toMatchObject({ canReview: true, review: null });
    const put = await ctx
      .http()
      .put(`/v1/client/appointments/${mine.id}/review`)
      .set(anna)
      .send({ rating: 3, text: 'OK' })
      .expect(200);
    expect(put.body.review).toMatchObject({ rating: 3, text: 'OK' });

    // Bob's visit looks like a missing one.
    await ctx.http().get(`/v1/client/appointments/${bobs.id}/review`).set(anna).expect(404);
    await ctx
      .http()
      .put(`/v1/client/appointments/${bobs.id}/review`)
      .set(anna)
      .send({ rating: 1 })
      .expect(404);
    await ctx.http().get('/v1/client/appointments/not-a-uuid/review').set(anna).expect(404);
  });
});

describe('showing reviews', () => {
  it('C48: exports every matching review beyond 10,000 and logs the full count', async () => {
    const visits = await ctx.prisma.appointment.createManyAndReturn({
      select: { id: true },
      data: Array.from({ length: 10001 }, (_, i) => {
        const endAt = new Date(Date.now() - (i + 1) * 3600000);
        return {
          locationId,
          staffId: kasiaId,
          serviceId,
          status: 'completed' as const,
          source: 'manual' as const,
          startAt: new Date(endAt.getTime() - 1800000),
          endAt,
          blockedUntil: endAt,
          priceGrosze: 8000,
          durationMinutes: 30,
          bufferMinutes: 0,
        };
      }),
    });
    await ctx.prisma.visitReview.createMany({
      data: visits.map(({ id }, i) => ({
        appointmentId: id,
        locationId,
        staffId: kasiaId,
        rating: 5,
        text: 'review-' + i,
      })),
    });
    const csv = await ctx
      .http()
      .get(`${base}/reviews/export.csv`)
      .set(owner.auth)
      .query({ rating: 5 })
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    expect(new Set((csv.body as string).match(/review-\d+/g)).size).toBe(10001);
    const log = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'reviews.exported' },
    });
    expect(log.metadata).toMatchObject({ count: 10001 });
  }, 30000);

  it('the salon page: averages per specialist, no client data, nothing while off', async () => {
    await switchOn();
    const a = await book(10, kasiaId);
    const b = await book(11, kasiaId, BOB);
    const c = await book(12, olaId);
    for (const v of [a, b, c]) await tookPlace(v.id, 1);
    await review(a.token, { rating: 5, text: 'Świetnie' });
    await review(b.token, { rating: 4 });
    await review(c.token, { rating: 2, text: 'Za krótko' });

    const page = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(page.body).toMatchObject({ enabled: true, count: 3, average: 3.7, nextBefore: null });
    // Task 380: the reviews by stars, index 0 = one star.
    expect(page.body.stars).toEqual([0, 1, 0, 1, 1]);
    expect(page.body.staff).toEqual([
      { staffId: kasiaId, displayName: 'Kasia', count: 2, average: 4.5 },
      { staffId: olaId, displayName: 'Ola', count: 1, average: 2 },
    ]);
    expect(page.body.items.map((r: { rating: number }) => r.rating)).toEqual([2, 4, 5]);
    expect(Object.keys(page.body.items[0]).sort()).toEqual([
      'createdAt',
      'id',
      'rating',
      'repliedAt',
      'reply',
      'serviceName',
      'staffId',
      'staffName',
      'text',
    ]);
    expect(JSON.stringify(page.body)).not.toContain('Anna');

    // Task 384: the stars of each specialist on the salon page (the booking step shows them).
    const salonPage = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    const starsOf = (body: {
      staff: { id: string; rating: number | null; reviewCount: number }[];
    }) => body.staff.map((s) => [s.id, s.rating, s.reviewCount]);
    expect(starsOf(salonPage.body)).toEqual([
      [kasiaId, 4.5, 2],
      [olaId, 2, 1],
    ]);

    const kasias = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/reviews`)
      .query({ staffId: kasiaId })
      .expect(200);
    expect(kasias.body).toMatchObject({ count: 2, average: 4.5, stars: [0, 0, 0, 1, 1] });
    expect(kasias.body.items).toHaveLength(2);

    // Task 380: only the reviews with the stars asked for; the summary stays.
    const twos = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/reviews`)
      .query({ rating: 2 })
      .expect(200);
    expect(twos.body).toMatchObject({ count: 3, average: 3.7, stars: [0, 1, 0, 1, 1] });
    expect(twos.body.items.map((r: { text: string | null }) => r.text)).toEqual(['Za krótko']);
    const kasiaTwos = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/reviews`)
      .query({ staffId: kasiaId, rating: 2 })
      .expect(200);
    expect(kasiaTwos.body.items).toEqual([]);
    for (const bad of ['0', '6', '4.5', 'abc']) {
      await ctx
        .http()
        .get(`/v1/public/locations/${slug}/reviews`)
        .query({ rating: bad })
        .expect(400);
    }

    // Switched off: the reviews are kept but not shown.
    const current = await ctx.http().get(`${base}/review-settings`).set(owner.auth);
    await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: current.body.version, enabled: false, requestHours: 3 })
      .expect(200);
    const off = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(off.body).toEqual({
      enabled: false,
      count: 0,
      average: null,
      stars: [0, 0, 0, 0, 0],
      staff: [],
      items: [],
      nextBefore: null,
    });
    expect(await ctx.prisma.visitReview.count()).toBe(3);
    const salonOff = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(starsOf(salonOff.body)).toEqual([
      [kasiaId, null, 0],
      [olaId, null, 0],
    ]);

    await ctx.http().get('/v1/public/locations/no-such-salon/reviews').expect(404);
  });

  it('pages of 20, newest first', async () => {
    await switchOn();
    const visit = await book(10);
    await tookPlace(visit.id, 1);
    const template = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = template;
    for (let i = 0; i < 22; i += 1) {
      const startAt = new Date(template.startAt.getTime() - (i + 1) * DAY_MS);
      const copy = await ctx.prisma.appointment.create({
        data: {
          ...fields,
          holdContact: undefined,
          checkoutServices: undefined,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          blockedUntil: new Date(startAt.getTime() + 30 * 60_000),
        },
      });
      await ctx.prisma.visitReview.create({
        data: { appointmentId: copy.id, locationId, staffId: kasiaId, rating: (i % 5) + 1 },
      });
    }
    const first = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.count).toBe(22);
    const second = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/reviews`)
      .query({ before: first.body.nextBefore })
      .expect(200);
    expect(second.body.items).toHaveLength(2);
    expect(second.body.nextBefore).toBeNull();
    const ids = [...first.body.items, ...second.body.items].map((r: { id: string }) => r.id);
    expect(new Set(ids).size).toBe(22);

    // Task 380: the filter by stars pages the same way; 22 reviews of 1…5 stars in turn.
    expect(first.body.stars).toEqual([5, 5, 4, 4, 4]);
    const ones = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/reviews`)
      .query({ rating: 1 })
      .expect(200);
    expect(ones.body.items).toHaveLength(5);
    expect(ones.body.items.every((r: { rating: number }) => r.rating === 1)).toBe(true);
    expect(ones.body.nextBefore).toBeNull();
  });

  it('the cabinet: with the client name; staff see only their own visits', async () => {
    await switchOn();
    const a = await book(10, kasiaId);
    const c = await book(12, olaId, BOB);
    await tookPlace(a.id, 1);
    await tookPlace(c.id, 1);
    await review(a.token, { rating: 5 });
    await review(c.token, { rating: 3 });

    const all = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    // Task 385: "Pobierz CSV" — every review with the client's name, newest first, filters kept.
    const csv = await ctx
      .http()
      .get(`${base}/reviews/export.csv`)
      .set(owner.auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = (csv.body as string)
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe(
      '"Data opinii";"Ocena";"Specjalista";"Usługa";"Data wizyty";"Klient";"Opinia";"Odpowiedź salonu";"Data odpowiedzi";"Prywatna"',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"3";"Ola";"Strzyżenie"');
    expect(lines[1]).toContain('"Bob Nowak"');
    const fives = await ctx
      .http()
      .get(`${base}/reviews/export.csv`)
      .query({ rating: 5, lang: 'en' })
      .set(owner.auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    const fiveLines = (fives.body as string).trim().split('\r\n');
    expect(fiveLines[0]).toContain('"Review date";"Stars"');
    expect(fiveLines[0]).toMatch(/;"Private"$/);
    expect(fiveLines[1]).toMatch(/;"No"$/);
    expect(fiveLines).toHaveLength(2);
    expect(fiveLines[1]).toContain('"Anna Kowalska"');
    const logged = await ctx.prisma.auditLog.count({ where: { action: 'reviews.exported' } });
    expect(logged).toBe(2);

    // Task 383: each specialist with reviews, for the chips; the filter by one of them.
    expect(all.body.staff).toEqual([
      { staffId: kasiaId, displayName: 'Kasia', count: 1, average: 5 },
      { staffId: olaId, displayName: 'Ola', count: 1, average: 3 },
    ]);
    const olas = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ staffId: olaId })
      .set(owner.auth)
      .expect(200);
    expect(olas.body).toMatchObject({ count: 1, average: 3, stars: [0, 0, 1, 0, 0] });
    expect(olas.body.staff).toHaveLength(2);
    expect(olas.body.items.map((r: { staffName: string }) => r.staffName)).toEqual(['Ola']);
    expect(all.body).toMatchObject({ enabled: true, count: 2, average: 4, stars: [0, 0, 1, 0, 1] });
    // Task 380: the salon looks for its lower ratings.
    const threes = await ctx.http().get(`${base}/reviews`).query({ rating: 3 }).set(owner.auth);
    expect(threes.status).toBe(200);
    expect(threes.body.items.map((r: { appointmentId: string }) => r.appointmentId)).toEqual([
      c.id,
    ]);
    expect(all.body.items[0]).toMatchObject({
      rating: 3,
      staffName: 'Ola',
      customerName: 'Bob Nowak',
      appointmentId: c.id,
      serviceName: 'Strzyżenie',
    });

    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: kasiaId },
      data: { userId: kasia.userId },
    });
    const own = await ctx.http().get(`${base}/reviews`).set(kasia.auth).expect(200);
    // Task 385: the CSV is for owners and managers only.
    await ctx.http().get(`${base}/reviews/export.csv`).set(kasia.auth).expect(403);
    expect(own.body.count).toBe(1);
    // Staff with only their own visits count only their own stars.
    expect(own.body.stars).toEqual([0, 0, 0, 0, 1]);
    // Task 383: and see only themselves among the specialists.
    expect(own.body.staff).toEqual([
      { staffId: kasiaId, displayName: 'Kasia', count: 1, average: 5 },
    ]);
    expect(own.body.items).toEqual([
      expect.objectContaining({ appointmentId: a.id, customerName: 'Anna Kowalska' }),
    ]);

    // An anonymised client's review stays, without the name.
    const annaCard = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
    await ctx.prisma.customer.update({
      where: { id: annaCard.customerId! },
      data: { anonymizedAt: new Date() },
    });
    const after = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    expect(after.body.items[1]).toMatchObject({ customerId: null, customerName: null });
  });

  it('the cabinet: chips and the filter by service (task 420)', async () => {
    await switchOn();
    const beard = await ctx.prisma.service.create({
      data: { locationId, name: 'Broda', durationMinutes: 30, priceGrosze: 5000, sortOrder: -1 },
    });
    const a = await book(10, kasiaId);
    const b = await book(11, kasiaId, BOB);
    const c = await book(12, olaId);
    for (const v of [a, b, c]) await tookPlace(v.id, 1);
    // Bob's visit with Kasia was a beard trim.
    await ctx.prisma.appointment.update({ where: { id: b.id }, data: { serviceId: beard.id } });
    await review(a.token, { rating: 5 });
    await review(b.token, { rating: 2 });
    await review(c.token, { rating: 4 });

    const all = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    // Salon order: "Broda" first; each with its own stars.
    expect(all.body.services).toEqual([
      { serviceId: beard.id, name: 'Broda', count: 1, average: 2 },
      { serviceId, name: 'Strzyżenie', count: 2, average: 4.5 },
    ]);
    const cuts = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ serviceId })
      .set(owner.auth)
      .expect(200);
    expect(cuts.body).toMatchObject({ count: 2, average: 4.5, stars: [0, 0, 0, 1, 1] });
    expect(cuts.body.services).toHaveLength(2);
    expect(cuts.body.items.map((r: { serviceName: string }) => r.serviceName)).toEqual([
      'Strzyżenie',
      'Strzyżenie',
    ]);
    // With a specialist chosen the service chips count only their reviews.
    const kasias = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ staffId: kasiaId, serviceId })
      .set(owner.auth)
      .expect(200);
    expect(kasias.body.items.map((r: { appointmentId: string }) => r.appointmentId)).toEqual([
      a.id,
    ]);
    expect(kasias.body.services).toEqual([
      { serviceId: beard.id, name: 'Broda', count: 1, average: 2 },
      { serviceId, name: 'Strzyżenie', count: 1, average: 5 },
    ]);
    // A removed service keeps its chip.
    await ctx.prisma.service.update({ where: { id: beard.id }, data: { active: false } });
    const later = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    expect(later.body.services[0]).toMatchObject({ name: 'Broda', count: 1 });

    // The CSV keeps the filter.
    const csv = await ctx
      .http()
      .get(`${base}/reviews/export.csv`)
      .query({ serviceId: beard.id })
      .set(owner.auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    const lines = (csv.body as string).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"2";"Kasia";"Broda"');

    // Staff with only their own visits see only their own services.
    const ola = await signUp(ctx, 'ola@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: ola.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id: olaId }, data: { userId: ola.userId } });
    const own = await ctx.http().get(`${base}/reviews`).set(ola.auth).expect(200);
    expect(own.body.services).toEqual([{ serviceId, name: 'Strzyżenie', count: 1, average: 4 }]);
    // Another salon's service shows nothing.
    const other = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ serviceId: '00000000-0000-7000-8000-000000000000' })
      .set(owner.auth)
      .expect(200);
    expect(other.body).toMatchObject({ count: 0, items: [] });
  });
});

describe('«Napisz tylko do salonu» — a private review (owner, 28.11.2026)', () => {
  /** A member of the salon with this role and staff access level. */
  async function member(
    email: string,
    role: 'manager' | 'staff',
    staffAccess: 'specialist' | 'specialist_pro' | 'reception' = 'specialist',
  ) {
    const user = await signUp(ctx, email);
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        staffAccess,
        locations: { create: [{ locationId }] },
      },
    });
    return user;
  }

  it('alerts only the owner and current location managers on first submission of each kind', async () => {
    await switchOn();
    const manager = await member('manager@example.com', 'manager');
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'West' })
      .expect(201);
    const elsewhere = await member('west@example.com', 'manager');
    await ctx.prisma.membershipLocation.updateMany({
      where: { membership: { userId: elsewhere.userId } },
      data: { locationId: branch.body.id },
    });
    await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.com'), 'Other');
    await member('reception@example.com', 'staff', 'reception');
    await member('staff@example.com', 'staff');
    const pro = await member('pro@example.com', 'staff', 'specialist_pro');
    await ctx.prisma.membership.updateMany({
      where: { userId: pro.userId },
      data: { permissionOverrides: { manageSettings: true, manageAllAppointments: true } },
    });
    const removed = await member('former@example.com', 'manager');
    await ctx.prisma.membership.deleteMany({ where: { userId: removed.userId } });
    const shared = await book(10);
    const secret = await book(11, kasiaId, BOB);
    await tookPlace(shared.id, 1);
    await tookPlace(secret.id, 2);
    await review(shared.token, { rating: 5 });
    await review(secret.token, { rating: 2, text: 'Tylko dla was', private: true });
    await review(secret.token, { rating: 3 });
    const rows = await ctx.prisma.notification.findMany({
      where: { type: { startsWith: 'review.' } },
    });
    expect(rows).toHaveLength(4);
    for (const { userId } of [owner, manager]) {
      expect(
        rows
          .filter((row) => row.userId === userId)
          .map((row) => row.type)
          .sort(),
      ).toEqual(['review.new', 'review.private']);
    }
    for (const row of rows) {
      expect(row.appointmentId).toBeNull();
      expect(row.data).toEqual({ locationId, date: expect.any(String), time: expect.any(String) });
    }
  });

  it('rechecks access before reading and pushing, and respects the salon switch', async () => {
    await switchOn();
    const manager = await member('manager@example.com', 'manager');
    const removed = await member('former@example.com', 'manager');
    const secret = await book(10);
    const next = await book(11, kasiaId, BOB);
    await tookPlace(secret.id, 1);
    await tookPlace(next.id, 2);
    for (const user of [owner, manager, removed]) {
      await ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(user.auth)
        .send({
          endpoint: `https://fcm.googleapis.com/fcm/send/${user.userId}`,
          keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' },
        })
        .expect(204);
    }
    await review(secret.token, { rating: 1, text: 'Tylko dla was', private: true });
    const feed = async (user: SignedInUser) =>
      (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200)).body.filter(
        (n: { type: string }) => n.type.startsWith('review.'),
      );
    expect(await feed(manager)).toHaveLength(1);
    await ctx
      .http()
      .put(`${base}/staff-alert-settings`)
      .set(manager.auth)
      .send({ version: 0, newReviews: false })
      .expect(200);
    await review(next.token, { rating: 5 });
    expect(await feed(owner)).toHaveLength(1);
    await ctx.prisma.membership.updateMany({
      where: { userId: manager.userId },
      data: { role: 'staff' },
    });
    await ctx.prisma.membership.deleteMany({ where: { userId: removed.userId } });
    expect(await feed(manager)).toEqual([]);
    expect(await feed(removed)).toEqual([]);
    await deliverPush(ctx);
    const sent = ctx.push.sent.filter((n) => n.url.endsWith('/reviews'));
    expect(sent).toEqual([
      {
        endpoint: `https://fcm.googleapis.com/fcm/send/${owner.userId}`,
        title: 'Nowa prywatna wiadomość',
        body: 'Otwórz opinie',
        url: '/pl/app/reviews',
      },
    ]);
  });

  it('only owners and managers see it; never on the salon page or in the public stars', async () => {
    await switchOn();
    const shared = await book(10, kasiaId);
    const secret = await book(11, kasiaId, BOB);
    await tookPlace(shared.id, 1);
    await tookPlace(secret.id, 2);
    await review(shared.token, { rating: 5, text: 'Super' });
    // «Udostępnij wszystkim» is the default: no flag in the answer.
    const own = await ctx.http().get(`/v1/public/appointments/${shared.token}/review`);
    expect(own.body.review).not.toHaveProperty('private');

    const written = await review(secret.token, {
      rating: 1,
      text: 'Za długo czekałem',
      private: true,
    });
    expect(written.body.review).toMatchObject({ rating: 1, private: true });
    // Changing the stars without the flag keeps it private.
    const changed = await review(secret.token, { rating: 2, text: 'Za długo czekałem' });
    expect(changed.body.review).toMatchObject({ rating: 2, private: true });

    // The salon page, the specialists' stars, the directory: as if there were one review.
    const page = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(page.body).toMatchObject({ count: 1, average: 5, stars: [0, 0, 0, 0, 1] });
    expect(page.body.staff).toEqual([
      { staffId: kasiaId, displayName: 'Kasia', count: 1, average: 5 },
    ]);
    expect(JSON.stringify(page.body)).not.toContain('Za długo');
    const salon = await ctx.http().get(`/v1/public/locations/${slug}`).expect(200);
    expect(salon.body.staff.find((s: { id: string }) => s.id === kasiaId)).toMatchObject({
      rating: 5,
      reviewCount: 1,
    });
    const directory = await ctx.http().get('/v1/public/locations').expect(200);
    expect(directory.body.items.find((s: { slug: string }) => s.slug === slug)).toMatchObject({
      rating: 5,
      reviewCount: 1,
    });

    // The owner and a manager: both reviews, the private one marked.
    const manager = await member('manager@example.com', 'manager');
    for (const who of [owner, manager]) {
      const list = await ctx.http().get(`${base}/reviews`).set(who.auth).expect(200);
      expect(list.body).toMatchObject({ count: 2, average: 3.5 });
      expect(list.body.items).toEqual([
        expect.objectContaining({ rating: 2, text: 'Za długo czekałem', private: true }),
        expect.not.objectContaining({ private: expect.anything() }),
      ]);
    }

    const csv = await ctx
      .http()
      .get(`${base}/reviews/export.csv`)
      .set(manager.auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    const [header, privateRow, sharedRow] = (csv.body as string).trim().split('\r\n');
    expect(header).toMatch(/;"Prywatna"$/);
    expect(privateRow).toMatch(/"Za długo czekałem";.*;"Tak"$/);
    expect(sharedRow).toMatch(/"Super";.*;"Nie"$/);

    // Reception, Specjalista Pro and the specialist of the visit (Kasia): never.
    const reception = await member('reception@example.com', 'staff', 'reception');
    const pro = await member('pro@example.com', 'staff', 'specialist_pro');
    const kasia = await member('kasia@example.com', 'staff', 'specialist');
    for (const who of [reception, pro, kasia]) {
      // Kasia's visits: the Pro and the plain specialist see them as Kasia.
      if (who !== reception) {
        await ctx.prisma.staffMember.update({
          where: { id: kasiaId },
          data: { userId: who.userId },
        });
      }
      const list = await ctx.http().get(`${base}/reviews`).set(who.auth).expect(200);
      expect(list.body).toMatchObject({ count: 1, average: 5, stars: [0, 0, 0, 0, 1] });
      expect(list.body.staff).toEqual([
        { staffId: kasiaId, displayName: 'Kasia', count: 1, average: 5 },
      ]);
      expect(JSON.stringify(list.body)).not.toContain('Za długo');
      const onlyBad = await ctx
        .http()
        .get(`${base}/reviews`)
        .query({ rating: 2 })
        .set(who.auth)
        .expect(200);
      expect(onlyBad.body.items).toEqual([]);
    }

    // «Udostępnij wszystkim» again: public like any other.
    const opened = await review(secret.token, { rating: 2, private: false });
    expect(opened.body.review).not.toHaveProperty('private');
    const after = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(after.body).toMatchObject({ count: 2, average: 3.5 });
  });

  it('the client app writes it too; the flag must be true or false', async () => {
    await switchOn();
    const mine = await book(10);
    await tookPlace(mine.id, 1);
    const anna = await signIn(ANNA.email);
    const put = await ctx
      .http()
      .put(`/v1/client/appointments/${mine.id}/review`)
      .set(anna)
      .send({ rating: 4, text: 'Tylko dla was', private: true })
      .expect(200);
    expect(put.body.review).toMatchObject({ rating: 4, private: true });
    const got = await ctx
      .http()
      .get(`/v1/client/appointments/${mine.id}/review`)
      .set(anna)
      .expect(200);
    expect(got.body.review).toMatchObject({ private: true });
    expectError(
      (await review(mine.token, { rating: 4, private: 'yes' }, 400)).body,
      'VALIDATION_ERROR',
    );
    const page = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(page.body).toMatchObject({ count: 0, items: [] });
  });
});

describe('the salon answers a review (task 211)', () => {
  async function reviewed() {
    await switchOn();
    const visit = await book(10, kasiaId);
    await tookPlace(visit.id, 1);
    await review(visit.token, { rating: 4, text: 'Dobrze' });
    const list = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    return { visit, reviewId: list.body.items[0].id as string };
  }
  it('C48: two managers cannot replace the same answer or delete a newer one', async () => {
    const { reviewId, visit } = await reviewed();
    const url = `${base}/reviews/${reviewId}/reply`;
    const managers = await Promise.all(
      ['one', 'two'].map(async (name) => {
        const manager = await signUp(ctx, name + '@example.com');
        await ctx.prisma.membership.create({
          data: {
            userId: manager.userId,
            organizationId: orgId,
            role: 'manager',
            locations: { create: [{ locationId }] },
          },
        });
        return manager;
      }),
    );
    const first = await ctx.http().put(url).set(owner.auth).send({ text: 'First' }).expect(200);
    const expectedRepliedAt = first.body.repliedAt;
    const results = await Promise.all(
      managers.map((manager, i) =>
        ctx
          .http()
          .put(url)
          .set(manager.auth)
          .send({ text: 'Answer ' + i, expectedRepliedAt }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
    const saved = results.find((r) => r.status === 200)!.body;
    await ctx.http().delete(url).set(owner.auth).query({ expectedRepliedAt }).expect(409);
    await review(visit.token, { rating: 3, text: 'Changed' });
    await ctx
      .http()
      .put(url)
      .set(owner.auth)
      .send({
        text: 'Stale',
        expectedUpdatedAt: saved.updatedAt,
        expectedRepliedAt: saved.repliedAt,
      })
      .expect(409);
    expect(
      await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: reviewId } }),
    ).toMatchObject({ reply: saved.reply, text: 'Changed' });
    await ctx
      .http()
      .delete(url)
      .set(owner.auth)
      .query({ expectedRepliedAt: saved.repliedAt })
      .expect(200);
  });

  it('a delete made for an older review is refused like an edit', async () => {
    const { reviewId, visit } = await reviewed();
    const url = `${base}/reviews/${reviewId}/reply`;
    const seen = (await ctx.http().put(url).set(owner.auth).send({ text: 'Thanks' }).expect(200))
      .body;
    await review(visit.token, { rating: 1, text: 'Changed my mind' });
    const remove = (expectedUpdatedAt: string) =>
      ctx
        .http()
        .delete(url)
        .set(owner.auth)
        .query({ expectedRepliedAt: seen.repliedAt, expectedUpdatedAt });
    expectError((await remove(seen.updatedAt).expect(409)).body, 'VERSION_CONFLICT');
    expectError((await remove('yesterday').expect(400)).body, 'VALIDATION_ERROR');
    const row = await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: reviewId } });
    expect(row.reply).toBe('Thanks');
    expect((await remove(row.updatedAt.toISOString()).expect(200)).body.reply).toBeNull();
  });

  it('C48: two first answers cannot both win', async () => {
    const { reviewId } = await reviewed();
    const url = `${base}/reviews/${reviewId}/reply`;
    const results = await Promise.all(
      ['One', 'Two'].map((text) =>
        ctx.http().put(url).set(owner.auth).send({ text, expectedRepliedAt: null }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('the answer is shown on the salon page and to the client; changed or removed; logged', async () => {
    const { visit, reviewId } = await reviewed();
    const before = await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: reviewId } });
    // Task 382: "Bez odpowiedzi" — the review waits for an answer.
    const waiting = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ unanswered: 'true' })
      .set(owner.auth)
      .expect(200);
    expect(waiting.body.unanswered).toBe(1);
    expect(waiting.body.items.map((r: { id: string }) => r.id)).toEqual([reviewId]);

    const answered = await ctx
      .http()
      .put(`${base}/reviews/${reviewId}/reply`)
      .set(owner.auth)
      .send({ text: '  Dziękujemy, do zobaczenia!  ' })
      .expect(200);
    expect(answered.body).toMatchObject({
      id: reviewId,
      rating: 4,
      customerName: 'Anna Kowalska',
      reply: 'Dziękujemy, do zobaczenia!',
    });
    expect(answered.body.repliedAt).toEqual(expect.any(String));
    // The review's "changed" time stays the client's.
    expect(answered.body.updatedAt).toBe(before.updatedAt.toISOString());

    const page = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(page.body.items[0]).toMatchObject({ reply: 'Dziękujemy, do zobaczenia!' });
    // Task 382: answered — no longer under "Bez odpowiedzi"; the whole list still has it.
    const answeredList = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ unanswered: 'true' })
      .set(owner.auth)
      .expect(200);
    expect(answeredList.body).toMatchObject({ unanswered: 0, count: 1, items: [] });
    const whole = await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ unanswered: 'false' })
      .set(owner.auth)
      .expect(200);
    expect(whole.body.items).toHaveLength(1);
    await ctx
      .http()
      .get(`${base}/reviews`)
      .query({ unanswered: 'yes' })
      .set(owner.auth)
      .expect(400);

    const mine = await ctx.http().get(`/v1/public/appointments/${visit.token}/review`).expect(200);
    expect(mine.body.review).toMatchObject({ rating: 4, reply: 'Dziękujemy, do zobaczenia!' });

    // Writing again changes it; the client changing the review keeps it.
    await ctx
      .http()
      .put(`${base}/reviews/${reviewId}/reply`)
      .set(owner.auth)
      .send({ text: 'Dziękujemy!' })
      .expect(200);
    const changed = await review(visit.token, { rating: 5, text: 'Jednak super' });
    expect(changed.body.review).toMatchObject({ rating: 5, reply: 'Dziękujemy!' });

    expectError(
      (
        await ctx
          .http()
          .put(`${base}/reviews/${reviewId}/reply`)
          .set(owner.auth)
          .send({ text: '   ' })
          .expect(400)
      ).body,
      'VALIDATION_ERROR',
    );
    await ctx
      .http()
      .put(`${base}/reviews/${reviewId}/reply`)
      .set(owner.auth)
      .send({ text: 'x'.repeat(1001) })
      .expect(400);

    const removed = await ctx
      .http()
      .delete(`${base}/reviews/${reviewId}/reply`)
      .set(owner.auth)
      .expect(200);
    expect(removed.body).toMatchObject({ reply: null, repliedAt: null, rating: 5 });
    const gone = await ctx.http().get(`/v1/public/locations/${slug}/reviews`).expect(200);
    expect(gone.body.items[0]).toMatchObject({ reply: null, repliedAt: null });
    const again = await ctx.http().get(`${base}/reviews`).set(owner.auth).expect(200);
    expect(again.body.unanswered).toBe(1);

    const log = await ctx.prisma.auditLog.findMany({
      where: { entityType: 'review', entityId: reviewId },
      orderBy: { id: 'asc' },
    });
    expect(log.map((l) => l.action)).toEqual([
      'review.reply_set',
      'review.reply_set',
      'review.reply_removed',
    ]);
    // The answer's words are not kept in the log.
    expect(JSON.stringify(log)).not.toContain('Dziękujemy');
  });

  it('only owners and managers of the salon; another salon’s review is 404', async () => {
    const { reviewId } = await reviewed();
    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        permissionOverrides: { viewAllAppointments: true },
        locations: { create: [{ locationId }] },
      },
    });
    await ctx
      .http()
      .put(`${base}/reviews/${reviewId}/reply`)
      .set(kasia.auth)
      .send({ text: 'Dzięki' })
      .expect(403);
    await ctx.http().delete(`${base}/reviews/${reviewId}/reply`).set(kasia.auth).expect(403);

    const other = await signUp(ctx, 'other@example.com');
    const theirs = await createOrgWithLocation(ctx, other, 'Other');
    const theirBase = `/v1/organizations/${theirs.orgId}/locations/${theirs.locationId}`;
    await ctx
      .http()
      .put(`${theirBase}/reviews/${reviewId}/reply`)
      .set(other.auth)
      .send({ text: 'Hack' })
      .expect(404);
    await ctx
      .http()
      .put(`${base}/reviews/00000000-0000-7000-8000-000000000000/reply`)
      .set(owner.auth)
      .send({ text: 'Nic' })
      .expect(404);
    await ctx
      .http()
      .put(`${base}/reviews/not-a-uuid/reply`)
      .set(owner.auth)
      .send({ text: 'Nic' })
      .expect(404);
    const kept = await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: reviewId } });
    expect(kept.reply).toBeNull();
  });
});

it('J039: the client review contract covers no review, rating only and an edited review', async () => {
  await switchOn();
  const visit = await book(10);
  await tookPlace(visit.id, 2);
  const anna = await signIn(ANNA.email);
  const bob = await signIn(BOB.email);
  const url = `/v1/client/appointments/${visit.id}/review`;
  const contract = (method: 'get' | 'put') =>
    clientResponse(method, 'appointments/{id}/review', ANNA.email, ANNA.name, '600100200');
  const read = () => ctx.http().get(url).set(anna).expect(200).expect(contract('get'));
  expect((await read()).body.review).toBeNull();
  for (const text of [null, 'Great cut']) {
    const { body } = await ctx
      .http()
      .put(url)
      .set(anna)
      .send({ rating: 5, text: text ?? undefined })
      .expect(200)
      .expect(contract('put'));
    expect(body.review).toMatchObject({ rating: 5, text });
    expect((await read()).body).toEqual(body);
  }
  expectError((await ctx.http().get(url).set(bob).expect(404)).body, 'NOT_FOUND');
  expectError(
    (await ctx.http().put(url).set(bob).send({ rating: 1 }).expect(404)).body,
    'NOT_FOUND',
  );
});
