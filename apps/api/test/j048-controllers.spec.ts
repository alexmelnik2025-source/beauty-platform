import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { unsubscribeToken } from '../src/booking/rebook-reminder';
import { registeredResponseSchema } from '../src/common/openapi';
import { at, bookOnline, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  openPanel,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

// Resolve the documented operation from the actual request. openapi.spec.ts checks the
// saved components against the registered schemas. Compare parsed output too, so no
// additional fields can disappear silently during validation.
const { paths } = JSON.parse(
  readFileSync(resolve(__dirname, '../../../packages/api-client/openapi.json'), 'utf8'),
);
async function json(req: Test) {
  const { pathname } = new URL(req.url);
  const segments = pathname.split('/');
  const route = Object.keys(paths).find((path) => {
    const parts = path.split('/');
    return (
      parts.length === segments.length &&
      parts.every((part, i) => part.startsWith('{') || part === segments[i])
    );
  });
  if (!route) throw new Error('Undocumented path: ' + pathname);
  const ref =
    paths[route][req.method.toLowerCase()].responses[200].content['application/json'].schema.$ref;
  const schema = registeredResponseSchema(ref.split('/').pop());
  const { body } = await req.expect(200).expect('Content-Type', /json/);
  expect(schema.parse(body)).toStrictEqual(body);
  noContacts(body);
  return body;
}
async function error(req: Test, status: number, code: string) {
  const { body } = await req.expect(status);
  expectError(body, code);
  noContacts(body);
}
function noContacts(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(
    /anna\.client@example\.com|600\s*100\s*200|owner@example\.com/i,
  );
}
async function pastVisit(status: 'completed' | 'confirmed' | 'no_show', day = dayAhead(-2)) {
  const visit = await bookOnline(ctx, salon, at(dayAhead(3), 10));
  const startAt = new Date(at(day, 10)),
    endAt = new Date(at(day, 10, 30));
  const row = await ctx.prisma.appointment.update({
    where: { id: visit.appointmentId },
    data: {
      startAt,
      endAt,
      blockedUntil: endAt,
      status,
      ...(status === 'completed' ? { paidAt: startAt, paymentMethod: 'cash' } : {}),
    },
  });
  return { ...visit, customerId: row.customerId! };
}

it('limits delivery failures and retries to platform administrators', async () => {
  const admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  const { auth } = admin;
  const path = '/v1/admin/outbox';
  const failed = () =>
    json(
      ctx
        .http()
        .get(path + '/failed')
        .set(auth),
    );
  const stats = () => json(ctx.http().get(path).set(auth));
  const retry = () =>
    json(
      ctx
        .http()
        .post(path + '/retry')
        .set(auth)
        .send({ all: true }),
    );
  expect(await failed()).toEqual([]);
  expect(await stats()).toMatchObject({ failed: 0, problems: [] });
  expect(await retry()).toEqual({ requeued: 0 });
  await ctx.prisma.notificationOutbox.create({
    data: {
      type: 'client_confirmation',
      payload: { email: CLIENT.email },
      status: 'failed',
      attempts: 5,
      dedupeKey: 'j048',
    },
  });
  for (const url of [path, path + '/failed'])
    await error(ctx.http().get(url).set(salon.owner.auth), 404, 'NOT_FOUND');
  await error(
    ctx
      .http()
      .post(path + '/retry')
      .set(salon.owner.auth)
      .send({ all: true }),
    404,
    'NOT_FOUND',
  );
  expect(await stats()).toMatchObject({ failed: 1, status: 'warning' });
  const rows = await failed();
  expect(rows).toMatchObject([{ appointmentId: null, lastError: null }]);

  expect(await retry()).toEqual({ requeued: 1 });
  expect(await failed()).toEqual([]);
});

it('lists open visits and marks only real notifications read without returning contacts', async () => {
  const { auth } = salon.owner;
  const path = '/v1/me/notifications';
  const get = (suffix = '') =>
    json(
      ctx
        .http()
        .get(path + suffix)
        .query({ locationId: salon.locationId })
        .set(auth),
    );
  const mark = () =>
    json(
      ctx
        .http()
        .post(path + '/read')
        .set(auth)
        .send({ all: true }),
    );
  expect(await get()).toEqual([]);
  expect(await get('/open-visits')).toEqual({ total: 0, days: [], visits: [] });
  expect(await get('/unread-count')).toEqual({ unread: 0 });
  expect(await mark()).toEqual({ updated: 0 });
  const { appointmentId } = await pastVisit('confirmed');
  const list = await get();
  expect(list).toMatchObject([{ appointmentId, read: false }]);
  expect(await get('/unread-count')).toEqual({ unread: 1 });
  expect(await mark()).toEqual({ updated: 1 });
  expect(await get()).toMatchObject([{ read: true }]);
  await ctx.app.get(StaffAlertsJobs).run(new Date(at(dayAhead(-2), 22)));
  const open = await get('/open-visits');
  expect(open).toMatchObject({ total: 1, visits: [{ appointmentId }] });

  for (const suffix of ['', '/open-visits', '/unread-count'])
    await error(
      ctx
        .http()
        .get(path + suffix)
        .set(auth)
        .query({ locationId: 'bad' }),
      400,
      'VALIDATION_ERROR',
    );
  await error(
    ctx
      .http()
      .post(path + '/read')
      .set(auth)
      .send({}),
    400,
    'VALIDATION_ERROR',
  );
});

it('keeps browser subscription responses empty and private', async () => {
  const { auth } = salon.owner;
  const path = '/v1/me/push-subscriptions';
  const endpoint = 'https://fcm.googleapis.com/fcm/send/j048';
  const key = () => ctx.http().get(path + '/public-key');
  const publicKey = ctx.push.publicKey;
  expect(await json(key().set(auth))).toEqual({ publicKey });
  try {
    // Simulate a deployment without VAPID configured on the in-memory transport.
    Object.assign(ctx.push, { publicKey: null });
    expect(await json(key().set(auth))).toEqual({ publicKey: null });
  } finally {
    Object.assign(ctx.push, { publicKey });
  }
  await error(key(), 401, 'UNAUTHORIZED');
  for (const suffix of ['', '/remove']) {
    const body = suffix
      ? { endpoint }
      : { endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } };
    await ctx
      .http()
      .post(path + suffix)
      .set(auth)
      .send(body)
      .expect(204, '');
    await error(
      ctx
        .http()
        .post(path + suffix)
        .set(auth)
        .send({}),
      400,
      'VALIDATION_ERROR',
    );
  }
});

it('previews salon messages and handles disabled, sent and repeated offers and opt-outs', async () => {
  const {
    base,
    owner: { auth },
  } = salon;
  const preview = base + '/notification-preview';
  for (const salonText of ['', 'Zapraszamy'])
    await json(ctx.http().post(preview).set(auth).send({ kind: 'rebook', salonText }));
  await error(ctx.http().post(preview).set(auth).send({}), 400, 'VALIDATION_ERROR');
  const { appointmentId, customerId } = await pastVisit('no_show');
  const offer = base + '/appointments/' + appointmentId + '/rebook-offer';
  await error(ctx.http().get(offer), 401, 'UNAUTHORIZED');
  const settings = base + '/staff-alert-settings';
  await error(ctx.http().get(settings), 401, 'UNAUTHORIZED');
  const read = () => json(ctx.http().get(settings).set(auth));
  const update = () =>
    ctx.http().put(settings).set(auth).send({ version: 0, noShowRebookOffer: true });
  expect(await read()).toMatchObject({ version: 0 });
  expect(await json(ctx.http().get(offer).set(auth))).toMatchObject({ sentAt: null });
  await error(ctx.http().post(offer).set(auth), 409, 'FEATURE_OFF');
  expect(await json(update())).toEqual(await read());
  await error(update(), 409, 'VERSION_CONFLICT');
  const sent = await json(ctx.http().post(offer).set(auth));
  expect(sent.sentAt).toEqual(expect.any(String));
  expect(await json(ctx.http().get(offer).set(auth))).toEqual(sent);
  await error(ctx.http().post(offer).set(auth), 409, 'ALREADY_SENT');
  const token = unsubscribeToken(process.env.JWT_ACCESS_SECRET!, customerId);
  const stop = (value: string) => ctx.http().post('/v1/public/unsubscribe').send({ token: value });
  await error(stop('invalid'), 404, 'NOT_FOUND');
  const result = await json(stop(token));
  expect(result).toEqual({ salonName: 'Barber Centrum' });
  expect(await json(stop(token))).toEqual(result);
});

it('keeps public reviews anonymous and restricts replies and CSV to the salon', async () => {
  const {
    base,
    owner: { auth },
    slug,
  } = salon;
  const settings = base + '/review-settings';
  await error(ctx.http().get(settings), 401, 'UNAUTHORIZED');
  const read = () => json(ctx.http().get(settings).set(auth));
  const enable = () =>
    ctx.http().put(settings).set(auth).send({ version: 0, enabled: true, requestHours: 2 });
  expect(await read()).toMatchObject({ enabled: false });
  expect(await json(enable())).toEqual(await read());
  await error(enable(), 409, 'VERSION_CONFLICT');
  const reviews = base + '/reviews';
  const page = '/v1/public/locations/' + slug + '/reviews';
  const publicList = () => json(ctx.http().get(page));
  const list = () => json(ctx.http().get(reviews).set(auth));
  const csv = async () => {
    const res = await ctx
      .http()
      .get(reviews + '/export.csv')
      .set(auth)
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    noContacts(res.text);
    return res.text.trim().split(/\r?\n/);
  };
  expect((await list()).items).toEqual([]);
  expect((await publicList()).items).toEqual([]);
  expect(await csv()).toHaveLength(1);
  const { manageToken, appointmentId } = await pastVisit('completed');
  const path = '/v1/public/appointments/' + manageToken + '/review';
  expect(await json(ctx.http().get(path))).toMatchObject({ review: null });
  await error(ctx.http().put(path).send({ rating: 6 }), 400, 'VALIDATION_ERROR');
  expect(await json(ctx.http().put(path).send({ rating: 4, text: 'Super' }))).toMatchObject({
    review: { text: 'Super' },
  });
  const saved = await json(ctx.http().put(path).send({ rating: 5, text: '' }));
  expect(saved.review).toMatchObject({ rating: 5, text: null, reply: null });
  const items = (await list()).items;
  expect(items).toHaveLength(1);
  const reply = '/reviews/' + items[0].id + '/reply';
  const url = base + reply;
  const answered = await json(ctx.http().put(url).set(auth).send({ text: 'Dzięki' }));
  expect(answered.reply).toBe('Dzięki');
  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  const foreign = '/v1/organizations/' + orgId + '/locations/' + locationId + reply;
  await error(ctx.http().put(foreign).set(other.auth).send({ text: 'Other' }), 404, 'NOT_FOUND');
  await error(ctx.http().delete(foreign).set(other.auth), 404, 'NOT_FOUND');
  const published = await publicList();
  expect(published.items).toMatchObject([{ reply: 'Dzięki' }]);
  const mine = await json(ctx.http().get(path));
  expect(mine.review.reply).toBe('Dzięki');

  for (const privateValue of [CLIENT.name, appointmentId, manageToken])
    expect(JSON.stringify(published)).not.toContain(privateValue);
  const lines = await csv();
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain('Dzięki');
  expect(await json(ctx.http().delete(url).set(auth))).toMatchObject({
    reply: null,
    repliedAt: null,
  });
  await error(
    ctx
      .http()
      .get(reviews + '/export.csv')
      .set(salon.kasia.auth),
    403,
    'FORBIDDEN',
  );
  await error(ctx.http().get(reviews).set(auth).query({ rating: 6 }), 400, 'VALIDATION_ERROR');
  await error(ctx.http().get(page).query({ rating: 6 }), 400, 'VALIDATION_ERROR');
  await error(ctx.http().get('/v1/public/appointments/nope/review'), 404, 'NOT_FOUND');
});

it('checks earnings and statement before and after a paid visit and setting a personal goal', async () => {
  const { base, kasia, orgId, locationId, staffId, otherStaffId } = salon;
  const member = await ctx.prisma.membership.findFirstOrThrow({ where: { userId: kasia.userId } });
  await ctx.prisma.membershipLocation.create({ data: { membershipId: member.id, locationId } });
  const path = base + '/my-analysis';
  const goal = (amountGrosze: number | null, version: number) =>
    ctx
      .http()
      .put(path + '/goal')
      .set(kasia.auth)
      .send({ amountGrosze, version });
  await error(goal(800000, 0), 403, 'FORBIDDEN');
  await ctx
    .http()
    .put('/v1/organizations/' + orgId + '/members/' + member.id + '/permissions')
    .set(salon.owner.auth)
    .send({
      version: member.version,
      access: 'specialist',
      staffCategoryId: null,
      overrides: { viewOwnEarnings: true },
    })
    .expect(200);
  const day = dayAhead(0);
  const month = day.slice(0, 7);
  const statement = base + '/my-statement';
  const read = () => json(ctx.http().get(statement).query({ month }).set(kasia.auth));
  const analysis = () => json(ctx.http().get(path).set(kasia.auth));
  expect(await read()).toMatchObject({ visits: 0, revenueGrosze: 0 });
  expect(await analysis()).toMatchObject({
    goal: { amountGrosze: null },
    current: { totalGrosze: 0 },
  });
  await ctx.prisma.staffMember.update({
    where: { id: staffId },
    data: { commissionPermille: 400 },
  });
  await pastVisit('completed', day);
  const saved = await json(goal(800000, 0));
  expect(saved).toEqual({ amountGrosze: 800000, version: 1 });
  const report = await read();
  const summary = await analysis();

  expect(report).toMatchObject({ visits: 1, revenueGrosze: 8000, payoutGrosze: 3200 });
  expect(summary).toMatchObject({ goal: saved, current: { totalGrosze: 3200 } });
  expect(await json(goal(null, 1))).toEqual({ amountGrosze: null, version: 2 });
  for (const url of [statement, path])
    await error(
      ctx.http().get(url).query({ month, staffId: otherStaffId }).set(kasia.auth),
      403,
      'FORBIDDEN',
    );
});
